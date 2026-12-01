import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import { cleanUpTemporaryDirectories, ENGINE_ROOT, json, makeProject, orchestrate, runGit, temporaryDirectory } from "../lib/harness.mjs";

const W = await import(pathToFileURL(join(ENGINE_ROOT, "worktrees.mjs")));
const { canonical } = await import(pathToFileURL(join(ENGINE_ROOT, "git.mjs")));

after(cleanUpTemporaryDirectories);

const LATER = Date.now() + 30 * 86400e3;            // everything made in the test is 30 days old by then
const QUIET = { PATHFINDER_DISK_WARN_GB: "0", PATHFINDER_DISK_FLOOR_GB: "0" };
const report = (root, extra = {}) => W.worktreeReport({ root, env: QUIET, now: LATER, cwd: root, ...extra });
const prune = (root, extra = {}) => W.pruneWorktrees({ root, env: QUIET, now: LATER, cwd: root, ...extra });
const find = (r, path) => r.worktrees.find((w) => canonical(w.path) === canonical(path));

/** A repository (no remote) with one worktree per name, each on its own branch. */
function project(names, { ignore = [] } = {}) {
  const root = canonical(makeProject({ mode: "orchestrator" }));
  if (ignore.length) {
    writeFileSync(join(root, ".gitignore"), readFileSync(join(root, ".gitignore"), "utf8") + ignore.join("\n") + "\n");
    runGit(["commit", "--quiet", "-am", "ignore"], root);
  }
  const paths = {};
  for (const name of names) {
    paths[name] = join(root, ".pathfinder", "worktrees", name);
    runGit(["worktree", "add", "--quiet", "-b", `ticket/${name}`, paths[name]], root);
  }
  return { root, paths };
}

function commit(path, file = "work.txt", text = "work\n") {
  writeFileSync(join(path, file), text);
  runGit(["add", file], path);
  runGit(["commit", "--quiet", "-m", `add ${file}`], path);
}

function gitDirOf(path) {
  return spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: path, encoding: "utf8" }).stdout.trim();
}

function old(path, days = 40) {
  const t = (Date.now() - days * 86400e3) / 1000;
  utimesSync(path, t, t);
}

describe("worktree lifecycle report", () => {
  it("classifies integrated, unintegrated and dirty worktrees, and never counts pushed as integrated", () => {
    const { root, paths } = project(["1.1", "1.2", "1.3"]);
    commit(paths["1.2"]);                                         // unique work, no remote
    writeFileSync(join(paths["1.3"], "draft.txt"), "untracked\n"); // dirty
    const r = report(root);
    assert.equal(r.ok, true);
    assert.equal(r.remote, false);
    const [a, b, c] = ["1.1", "1.2", "1.3"].map((k) => find(r, paths[k]));
    assert.equal(a.state, "integrated-inactive");
    assert.equal(a.removable, true);
    assert.equal(b.integrated, false);
    assert.equal(b.pushed, false);
    assert.match(b.reasons.join(), /1 commits not in main \(no remote: nothing is pushed\)/);
    assert.equal(c.clean, false);
    assert.match(c.reasons.join(), /uncommitted or untracked/);
    assert.ok(r.worktrees.find((w) => w.main).reasons.includes("the main checkout"));

    const remote = canonical(temporaryDirectory("orchestrate-remote-"));
    runGit(["init", "--quiet", "--bare", remote], remote);
    runGit(["remote", "add", "origin", remote], root);
    runGit(["push", "--quiet", "origin", "main", "ticket/1.2"], root);
    runGit(["fetch", "--quiet", "origin"], root);
    const pushed = find(report(root), paths["1.2"]);
    assert.equal(pushed.pushed, true);
    assert.equal(pushed.removable, false);
    assert.match(pushed.reasons.join(), /pushed, but pushed is not integrated/);
  });

  it("keeps a recently active worktree and one the command runs inside", () => {
    const { root, paths } = project(["2.1"]);
    assert.match(find(W.worktreeReport({ root, env: QUIET, cwd: root }), paths["2.1"]).reasons.join(), /active in the last 7 days/);
    assert.match(find(report(root, { cwd: paths["2.1"] }), paths["2.1"]).reasons.join(), /runs inside it/);
  });

  it("an ignored file that is not reproducible blocks removal; reproducible trees do not", () => {
    const { root, paths } = project(["3.1"], { ignore: [".env", "node_modules/", "__pycache__/"] });
    mkdirSync(join(paths["3.1"], "node_modules", "x"), { recursive: true });
    mkdirSync(join(paths["3.1"], "src", "__pycache__"), { recursive: true });
    writeFileSync(join(paths["3.1"], "src", "__pycache__", "m.pyc"), "x");
    assert.equal(find(report(root), paths["3.1"]).removable, true);
    writeFileSync(join(paths["3.1"], ".env"), "SECRET=1\n");
    const w = find(report(root), paths["3.1"]);
    assert.equal(w.removable, false);
    assert.match(w.reasons.join(), /ignored files that may be unique: \.env/);
  });

  it("finds orphan folders and registrations whose folder is gone", () => {
    const { root, paths } = project(["4.1", "4.2"]);
    const orphan = join(root, ".pathfinder", "worktrees", "9.9");
    mkdirSync(orphan, { recursive: true });
    writeFileSync(join(orphan, ".git"), `gitdir: ${join(root, ".git", "worktrees", "9.9")}\n`);
    writeFileSync(join(orphan, "unsaved.txt"), "maybe unique\n");
    rmSync(paths["4.2"], { recursive: true, force: true });
    const r = report(root);
    assert.equal(r.orphans.length, 1);
    assert.equal(r.orphans[0].gitdirExists, false);
    assert.equal(find(r, paths["4.2"]).state, "missing");
    const done = prune(root, { execute: true, removeIntegrated: true });
    assert.ok(existsSync(join(orphan, "unsaved.txt")), "an orphan is never removed");
    assert.ok(done.actions.some((a) => a.kind === "prune-metadata" && a.ok));
    assert.equal(find(report(root), paths["4.2"]), undefined);
  });

  it("reads thresholds from the marker and the environment", () => {
    const root = canonical(makeProject({ modeFile: "# Execution Mode\n\n<!-- pathfinder:execution-mode orchestrator -->\n<!-- pathfinder:worktrees inactive-days=3 tmp-hours=6 -->\n" }));
    assert.deepEqual(W.readWorktreePolicy(root, {}), { valid: true, inactiveDays: 3, tmpHours: 6, source: "marker" });
    assert.equal(W.readWorktreePolicy(root, { PATHFINDER_WORKTREE_INACTIVE_DAYS: "1" }).inactiveDays, 1);
    assert.equal(W.readWorktreePolicy(root, { PATHFINDER_WORKTREE_TMP_HOURS: "x" }).valid, false);
    const bad = canonical(makeProject({ modeFile: "<!-- pathfinder:worktrees days=3 -->\n" }));
    assert.equal(W.readWorktreePolicy(bad, {}).valid, false);
  });
});

describe("worktree prune", () => {
  it("is a dry run by default", () => {
    const { root, paths } = project(["5.1"]);
    const r = prune(root, { removeIntegrated: true });
    assert.equal(r.executed, false);
    assert.deepEqual(r.actions.map((a) => a.kind), ["remove"]);
    assert.ok(existsSync(paths["5.1"]));
  });

  it("removes stale temporary folders and inactive worktrees' dependency trees only", () => {
    const { root, paths } = project(["6.1", "6.2"], { ignore: ["node_modules/"] });
    commit(paths["6.2"]);                                         // unintegrated: deps go, the worktree stays
    for (const key of ["6.1", "6.2"]) {
      mkdirSync(join(paths[key], "node_modules", "pkg"), { recursive: true });
      writeFileSync(join(paths[key], "node_modules", "pkg", "index.js"), "x");
    }
    const stale = join(paths["6.1"], ".pathfinder", "tmp", "tmpabc");
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(stale, "big.bin"), "x".repeat(4096));
    old(join(stale, "big.bin")); old(stale); old(join(paths["6.1"], ".pathfinder", "tmp"));
    const fresh = join(paths["6.2"], ".pathfinder", "review", "tmp");
    mkdirSync(fresh, { recursive: true });
    writeFileSync(join(fresh, "now.txt"), "in use");
    for (const key of ["6.1", "6.2"]) old(join(gitDirOf(paths[key]), "index"));   // both inactive for 40 days
    const r = W.pruneWorktrees({ root, env: QUIET, now: Date.now() + 3600e3, cwd: root, execute: true });
    assert.ok(r.actions.every((a) => a.ok), JSON.stringify(r.actions));
    assert.ok(!existsSync(join(paths["6.1"], ".pathfinder", "tmp")), "40 days old: removed");
    assert.ok(existsSync(join(fresh, "now.txt")), "written an hour ago: kept");
    for (const key of ["6.1", "6.2"]) assert.ok(!existsSync(join(paths[key], "node_modules")));
    assert.ok(existsSync(join(paths["6.2"], "work.txt")), "the unintegrated worktree itself stays");
    assert.ok(!r.actions.some((a) => a.kind === "remove"), "nothing is removed without --remove-integrated");
  });

  it("dependency trees are taken from inactive worktrees, never through a link or when tracked", { skip: process.platform === "win32" }, () => {
    const { root, paths } = project(["7.1", "7.2"], { ignore: ["node_modules"] });
    const keep = temporaryDirectory("orchestrate-linked-");
    writeFileSync(join(keep, "keep.js"), "x");
    symlinkSync(keep, join(paths["7.1"], "node_modules"));
    mkdirSync(join(paths["7.2"], "node_modules"), { recursive: true });
    writeFileSync(join(paths["7.2"], "node_modules", "a.js"), "x");
    prune(root, { execute: true });
    assert.ok(existsSync(join(keep, "keep.js")), "a linked tree's target is untouched");
    assert.ok(!existsSync(join(paths["7.2"], "node_modules")));
  });

  it("archives evidence, then removes an integrated worktree and keeps its branch", () => {
    const { root, paths } = project(["8.1"], { ignore: ["node_modules/"] });
    const wt = paths["8.1"];
    mkdirSync(join(wt, ".pathfinder", "review", "tmp"), { recursive: true });
    writeFileSync(join(wt, ".pathfinder", "review", "tmp", "junk"), "x");
    mkdirSync(join(wt, ".pathfinder", "logs"), { recursive: true });
    writeFileSync(join(wt, ".pathfinder", "logs", "run.log"), "evidence\n");
    writeFileSync(join(wt, "context", "current-ticket.md"), "# 8.1\nState: done\n");
    mkdirSync(join(wt, "node_modules"), { recursive: true });
    const r = prune(root, { execute: true, removeIntegrated: true });
    const removed = r.actions.find((a) => a.kind === "remove");
    assert.equal(removed.ok, true, removed.message);
    assert.ok(!existsSync(wt));
    assert.ok(removed.evidence.startsWith(join(root, ".pathfinder", "archive", "worktree-evidence-")));
    assert.equal(readFileSync(join(removed.evidence, ".pathfinder", "logs", "run.log"), "utf8"), "evidence\n");
    assert.ok(!existsSync(join(removed.evidence, ".pathfinder", "review", "tmp")));
    assert.match(readFileSync(join(removed.evidence, "context", "current-ticket.md"), "utf8"), /State: done/);
    const meta = JSON.parse(readFileSync(join(removed.evidence, "worktree.json"), "utf8"));
    assert.equal(meta.branch, "ticket/8.1");
    assert.deepEqual(meta.integratedInto, ["refs/heads/main"]);
    runGit(["rev-parse", "--verify", "ticket/8.1"], root);           // the branch is kept
  });

  it("re-checks at execution: work that appears after the report is not removed", () => {
    const { root, paths } = project(["9.1"]);
    const first = prune(root, { removeIntegrated: true });
    assert.deepEqual(first.actions.map((a) => a.kind), ["remove"]);
    writeFileSync(join(paths["9.1"], "late.txt"), "new work\n");
    const r = prune(root, { execute: true, removeIntegrated: true });
    assert.deepEqual(r.actions, []);
    assert.ok(existsSync(join(paths["9.1"], "late.txt")));
  });

  it("the CLI reports and prunes", () => {
    const { root, paths } = project(["10.1"]);
    old(join(gitDirOf(paths["10.1"]), "index"));                                   // the last sign of work was 40 days ago
    const env = QUIET;
    const r = json(orchestrate(["worktrees", "--json"], { root, env }));
    assert.equal(find(r, paths["10.1"]).state, "integrated-inactive");
    const dry = orchestrate(["worktrees", "prune", "--remove-integrated"], { root, env });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /would remove/);
    assert.match(dry.stdout, /dry run: pass --execute/);
    assert.equal(orchestrate(["worktrees", "--execute"], { root, env }).status, 2);
    const done = orchestrate(["worktrees", "prune", "--remove-integrated", "--execute"], { root, env });
    assert.equal(done.status, 0, done.stdout + done.stderr);
    assert.ok(!existsSync(paths["10.1"]));
  });
});
