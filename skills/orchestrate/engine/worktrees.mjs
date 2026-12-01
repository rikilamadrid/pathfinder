/**
 * Worktree lifecycle: what every linked worktree holds, what is safe to
 * reclaim, and the reclaiming itself.
 *
 * Disk is lost to worktrees in three ways: temporary folders that test and
 * review runs leave inside a worktree (`.pathfinder/tmp`,
 * `.pathfinder/review/tmp`), reproducible dependency trees (`node_modules`,
 * `.venv`, ...) in worktrees nobody is working in, and worktrees whose work
 * is already integrated. `worktreeReport` measures all three and classifies
 * every worktree; `pruneWorktrees` acts on that report and is a dry run
 * unless `execute` is set.
 *
 * Rules, enforced here rather than left to the caller:
 *
 *   - Unique work is never removed. A worktree is removable only when it is
 *     clean (no modified or untracked file), its HEAD is reachable from the
 *     default branch, it is inactive, it is not locked, nobody runs inside it,
 *     and it holds no ignored file that is not reproducible (an `.env`, a local
 *     database). Its branch is never deleted.
 *   - "Pushed" never counts as integrated, and a repository without a remote
 *     has nothing pushed: only reachability from the local default branch (or
 *     the remote's) makes work integrated.
 *   - Before a worktree is removed, its ignored `.pathfinder/` evidence, its
 *     `context/current-ticket.md` and `handoff.md`, and its branch and HEAD go
 *     to `<root>/.pathfinder/archive/worktree-evidence-<date>/<name>/`.
 *   - Dependency trees go only from inactive worktrees, only when Git confirms
 *     they are ignored, and never through a symlink.
 *   - Temporary folders go only when nothing in them changed for the
 *     threshold.
 *   - Orphan folders under `.pathfinder/worktrees/` that Git no longer knows
 *     are reported, never removed: their content cannot be checked.
 *
 * Thresholds: one optional marker line in the execution-mode file,
 *
 *     <!-- pathfinder:worktrees inactive-days=7 tmp-hours=24 -->
 *
 * overridden for one invocation by `PATHFINDER_WORKTREE_INACTIVE_DAYS` and
 * `PATHFINDER_WORKTREE_TMP_HOURS`.
 */

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { removeTree } from "./deps.mjs";
import { diskCheck } from "./disk.mjs";
import { canonical, defaultBranch, git, isIgnored } from "./git.mjs";
import { EXECUTION_MODE_PATH } from "./mode.mjs";

export const TMP_DIRS = Object.freeze([".pathfinder/tmp", ".pathfinder/review/tmp"]);
export const REPRODUCIBLE = Object.freeze(["node_modules", ".venv", "venv", ".next", ".turbo", ".parcel-cache",
  ".pytest_cache", ".mypy_cache", ".ruff_cache", "__pycache__"]);
export const ARCHIVE_DIR = ".pathfinder/archive";
export const DEFAULT_INACTIVE_DAYS = 7;
export const DEFAULT_TMP_HOURS = 24;
/** Ignored state files a worker keeps; archived with the evidence, so they never block removal. */
const EVIDENCE_FILES = Object.freeze(["context/current-ticket.md", "context/handoff.md"]);
const READ_ONLY = Object.freeze({ GIT_OPTIONAL_LOCKS: "0" });
const MARKER = /^<!--\s*pathfinder:worktrees\s+(.*?)\s*-->$/;
const DAY = 86400e3;
const HOUR = 3600e3;
/** What `.pathfinder/` holds that is not evidence: rebuilt or temporary. */
const NOT_EVIDENCE = new Set([...TMP_DIRS, ".pathfinder/deps", ".pathfinder/worktrees", ARCHIVE_DIR]);

const posix = (path) => path.split(sep).join("/");
const number = (text) => (typeof text === "string" && /^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : null);

/**
 * The thresholds in force: environment, then marker, then defaults.
 *
 * @returns {{valid: true, inactiveDays: number, tmpHours: number, source: string} | {valid: false, message: string}}
 */
export function readWorktreePolicy(root, env = process.env) {
  let inactiveDays = DEFAULT_INACTIVE_DAYS;
  let tmpHours = DEFAULT_TMP_HOURS;
  let source = "default";
  let content = "";
  try { content = readFileSync(join(root, ...EXECUTION_MODE_PATH.split("/")), "utf8"); } catch { content = ""; }
  for (const line of content.split(/\r?\n/)) {
    const match = MARKER.exec(line.trim());
    if (!match) continue;
    const fields = Object.fromEntries(match[1].split(/\s+/).map((pair) => pair.split("=")));
    const days = number(fields["inactive-days"]);
    const hours = number(fields["tmp-hours"]);
    const unknown = Object.keys(fields).filter((name) => !["inactive-days", "tmp-hours"].includes(name));
    if (unknown.length || (fields["inactive-days"] !== undefined && days === null) || (fields["tmp-hours"] !== undefined && hours === null)) {
      return { valid: false, message: `invalid worktrees marker \`${line.trim()}\`; expected <!-- pathfinder:worktrees inactive-days=<days> tmp-hours=<hours> -->` };
    }
    if (days !== null) inactiveDays = days;
    if (hours !== null) tmpHours = hours;
    source = "marker";
    break;
  }
  for (const [name, assign] of [["PATHFINDER_WORKTREE_INACTIVE_DAYS", (v) => { inactiveDays = v; }], ["PATHFINDER_WORKTREE_TMP_HOURS", (v) => { tmpHours = v; }]]) {
    if (env[name] === undefined || env[name] === "") continue;
    const value = number(env[name]);
    if (value === null) return { valid: false, message: `${name} must be a non-negative number` };
    assign(value);
    source = "environment";
  }
  return { valid: true, inactiveDays, tmpHours, source };
}

/** Allocated bytes and newest modification time under a path; links are not followed. */
export function measure(path) {
  let bytes = 0;
  let newest = 0;
  const visit = (current) => {
    let stats;
    try { stats = lstatSync(current); } catch { return; }
    bytes += (stats.blocks ?? 0) * 512 || stats.size;
    newest = Math.max(newest, stats.mtimeMs);
    if (stats.isDirectory()) {
      let names = [];
      try { names = readdirSync(current); } catch { return; }
      for (const name of names) visit(join(current, name));
    }
  };
  visit(path);
  return { bytes, newest };
}

/** Every worktree Git knows, with its lock and prunable flags. */
function registered(root) {
  const result = git(["worktree", "list", "--porcelain"], { cwd: root });
  if (!result.ok) return [];
  const entries = [];
  let current = null;
  for (const line of result.stdout.split("\n")) {
    if (line.startsWith("worktree ")) entries.push(current = { path: line.slice(9), head: null, branch: null, bare: false, locked: false, prunable: false });
    else if (!current) continue;
    else if (line.startsWith("HEAD ")) current.head = line.slice(5);
    else if (line.startsWith("branch ")) current.branch = line.slice(7).replace(/^refs\/heads\//, "");
    else if (line === "bare") current.bare = true;
    else if (line === "locked" || line.startsWith("locked ")) current.locked = true;
    else if (line === "prunable" || line.startsWith("prunable ")) current.prunable = true;
  }
  return entries;
}

const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** Ignored paths in a worktree, directories collapsed, forward-slashed and without a trailing slash. */
function ignoredPaths(path) {
  const result = git(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], { cwd: path });
  if (!result.ok) return null;
  return result.stdout.split("\0").filter(Boolean).map((entry) => entry.replace(/\/$/, ""));
}

/** Seconds since the epoch of the last sign of work: HEAD's commit, the index, the state file. */
function lastActivity(path) {
  const times = [];
  const commit = git(["log", "-1", "--format=%ct"], { cwd: path });
  if (commit.ok && commit.stdout.trim()) times.push(Number(commit.stdout.trim()) * 1000);
  const gitDir = git(["rev-parse", "--absolute-git-dir"], { cwd: path });
  for (const file of [gitDir.ok ? join(gitDir.stdout.trim(), "index") : null, join(path, "context", "current-ticket.md")]) {
    if (!file) continue;
    try { times.push(statSync(file).mtimeMs); } catch { /* absent */ }
  }
  return times.length ? Math.max(...times) : 0;
}

function within(parent, child) {
  const rel = relative(canonical(parent), canonical(child));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
}

function tmpFolders(path, policy, now) {
  const found = [];
  for (const dir of TMP_DIRS) {
    const full = join(path, ...dir.split("/"));
    let stats;
    try { stats = lstatSync(full); } catch { continue; }
    if (!stats.isDirectory()) continue;
    const { bytes, newest } = measure(full);
    found.push({ path: full, bytes, newest: new Date(newest).toISOString(), stale: now - newest > policy.tmpHours * HOUR });
  }
  return found;
}

/** One worktree's classification. */
function classify(root, entry, ctx) {
  const { policy, now, base, hasRemote, cwd } = ctx;
  const main = canonical(entry.path) === canonical(root);
  const info = { path: entry.path, branch: entry.branch, head: entry.head, main, locked: entry.locked, exists: existsSync(entry.path) };
  if (!info.exists) return { ...info, state: "missing", removable: false, reasons: ["registered but its folder is gone: `git worktree prune` forgets it (the branch stays)"], deps: [], tmp: [] };
  // Read-only: an ordinary `git status` refreshes the index, which would make every report look like new work.
  const status = git(["status", "--porcelain=v1", "--untracked-files=all"], { cwd: entry.path, env: READ_ONLY });
  info.clean = status.ok && status.stdout.trim() === "";
  info.changes = status.ok ? lines(status.stdout).length : null;
  const bases = [base ? `refs/heads/${base}` : null, base && hasRemote ? `refs/remotes/origin/${base}` : null]
    .filter((ref) => ref && git(["rev-parse", "--verify", "--quiet", ref], { cwd: root }).ok);
  info.integratedInto = entry.head ? bases.filter((ref) => git(["merge-base", "--is-ancestor", entry.head, ref], { cwd: root }).ok) : [];
  info.integrated = info.integratedInto.length > 0;
  info.remote = hasRemote;
  // Pushed is reported, never trusted as safety; without a remote nothing is pushed.
  info.pushed = hasRemote && Boolean(entry.head) && lines(git(["branch", "-r", "--contains", entry.head], { cwd: root }).stdout).length > 0;
  const unique = entry.head && bases.length ? git(["rev-list", "--count", entry.head, ...bases.map((ref) => `^${ref}`)], { cwd: root }) : null;
  info.uniqueCommits = unique?.ok ? Number(unique.stdout.trim()) : null;
  const activity = lastActivity(entry.path);
  info.lastActivity = activity ? new Date(activity).toISOString() : null;
  info.inUse = within(entry.path, cwd);
  info.inactive = !info.inUse && now - activity > policy.inactiveDays * DAY;
  const ignored = ignoredPaths(entry.path) ?? [];
  info.deps = [];
  const others = [];
  for (const rel of ignored) {
    const parts = rel.split("/");
    const full = join(entry.path, ...parts);
    let stats;
    try { stats = lstatSync(full); } catch { continue; }
    if (REPRODUCIBLE.includes(parts[parts.length - 1]) && stats.isDirectory()) {
      info.deps.push({ path: full, bytes: measure(full).bytes });
    } else if (rel === ".pathfinder" || rel.startsWith(".pathfinder/") || EVIDENCE_FILES.includes(rel)) {
      continue;                                       // evidence is archived before removal; tmp is reported below
    } else if (!parts.some((part) => REPRODUCIBLE.includes(part)) && !(stats.isDirectory() && isReproducibleTree(full))) {
      others.push(rel);
    }
  }
  info.ignoredOther = others;
  info.tmp = tmpFolders(entry.path, policy, now);
  info.bytes = main ? null : measure(entry.path).bytes;
  const reasons = [];
  if (main) reasons.push("the main checkout");
  if (entry.locked) reasons.push("locked (`git worktree unlock` first)");
  if (!info.clean) reasons.push(`${info.changes ?? "unknown"} uncommitted or untracked changes`);
  if (!info.integrated) reasons.push(info.uniqueCommits === null ? "integration cannot be checked (no default branch)" :
    `${info.uniqueCommits} commits not in ${base}${info.pushed ? " (pushed, but pushed is not integrated)" : hasRemote ? "" : " (no remote: nothing is pushed)"}`);
  if (info.inUse) reasons.push("this command runs inside it");
  else if (!info.inactive) reasons.push(`active in the last ${policy.inactiveDays} days`);
  if (others.length) reasons.push(`ignored files that may be unique: ${others.slice(0, 5).join(", ")}${others.length > 5 ? " ..." : ""}`);
  info.removable = reasons.length === 0;
  info.reasons = reasons;
  info.state = main ? "main" : info.removable ? "integrated-inactive" : info.integrated ? "integrated" : "unintegrated";
  return info;
}

/** A directory holding only reproducible trees (for example a folder of `__pycache__` only). */
function isReproducibleTree(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return false; }
  return names.length > 0 && names.every((name) => REPRODUCIBLE.includes(name) && lstatSync(join(dir, name)).isDirectory());
}

/** Folders under `.pathfinder/worktrees/` that Git does not list as worktrees. */
function orphans(root, known) {
  const dir = join(root, ".pathfinder", "worktrees");
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  const registeredPaths = new Set(known.map((entry) => canonical(entry.path)));
  return names.map((name) => join(dir, name)).filter((path) => {
    try { return lstatSync(path).isDirectory() && !registeredPaths.has(canonical(path)); } catch { return false; }
  }).map((path) => {
    const gitFile = join(path, ".git");
    let link = null;
    try { link = readFileSync(gitFile, "utf8").trim().replace(/^gitdir:\s*/, ""); } catch { /* none */ }
    return { path, bytes: measure(path).bytes, gitdir: link, gitdirExists: link ? existsSync(link) : false,
      reason: "not a registered worktree (its Git link was pruned or never made); its content cannot be checked, so it is never removed automatically" };
  });
}

/**
 * The whole picture, read-only.
 *
 * @returns {{ok: true, root, policy, disk, base, remote, worktrees, orphans, tmp, totals} | {ok: false, message: string}}
 */
export function worktreeReport({ root, env = process.env, now = Date.now(), cwd = process.cwd() }) {
  const policy = readWorktreePolicy(root, env);
  if (!policy.valid) return { ok: false, message: policy.message };
  const known = registered(root);
  if (!known.length) return { ok: false, message: `${root} is not a Git repository` };
  const base = defaultBranch(root);
  const hasRemote = lines(git(["remote"], { cwd: root }).stdout).length > 0;
  const ctx = { policy, now, base, hasRemote, cwd };
  const worktrees = known.filter((entry) => !entry.bare).map((entry) => classify(root, entry, ctx));
  const found = orphans(root, known);
  const sum = (items) => items.reduce((total, item) => total + (item.bytes ?? 0), 0);
  const totals = {
    worktreeBytes: sum(worktrees.filter((w) => !w.main)),
    depsBytes: sum(worktrees.flatMap((w) => w.deps ?? [])),
    tmpBytes: sum(worktrees.flatMap((w) => w.tmp ?? [])),
    staleTmpBytes: sum(worktrees.flatMap((w) => (w.tmp ?? []).filter((t) => t.stale))),
    orphanBytes: sum(found),
  };
  return { ok: true, root, policy, disk: diskCheck({ root, env }), base, remote: hasRemote, worktrees, orphans: found, totals };
}

/** The actions a prune would take, from a report. */
export function pruneActions(report, { removeIntegrated = false } = {}) {
  const actions = [];
  for (const w of report.worktrees) {
    for (const t of w.tmp ?? []) if (t.stale) actions.push({ kind: "tmp", worktree: w.path, path: t.path, bytes: t.bytes });
    if (!w.main && w.inactive) for (const d of w.deps ?? []) actions.push({ kind: "deps", worktree: w.path, path: d.path, bytes: d.bytes });
    if (removeIntegrated && w.removable) actions.push({ kind: "remove", worktree: w.path, path: w.path, bytes: w.bytes, branch: w.branch, head: w.head });
  }
  if (report.worktrees.some((w) => w.state === "missing")) actions.push({ kind: "prune-metadata", path: report.root, bytes: 0 });
  return actions;
}

/** Copy a worktree's evidence into the main checkout's archive; returns the folder. */
export function archiveEvidence(root, worktree, { now = Date.now(), base = null, integratedInto = [] } = {}) {
  if (!isIgnored(root, `${ARCHIVE_DIR}/x`)) throw new Error("`.pathfinder/` is not ignored by Git; add `/.pathfinder/` to .gitignore before archiving evidence");
  const day = new Date(now).toISOString().slice(0, 10);
  let dest = join(root, ...ARCHIVE_DIR.split("/"), `worktree-evidence-${day}`, basename(worktree.path));
  for (let n = 2; existsSync(dest); n += 1) dest = join(root, ...ARCHIVE_DIR.split("/"), `worktree-evidence-${day}`, `${basename(worktree.path)}-${n}`);
  mkdirSync(dest, { recursive: true });
  const evidence = join(worktree.path, ".pathfinder");
  if (existsSync(evidence) && !lstatSync(evidence).isSymbolicLink()) {
    cpSync(evidence, join(dest, ".pathfinder"), {
      recursive: true, verbatimSymlinks: true,
      filter: (source) => {
        const rel = posix(relative(worktree.path, source));
        if ([...NOT_EVIDENCE].some((skip) => rel === skip || rel.startsWith(`${skip}/`))) return false;
        return !rel.split("/").some((part) => REPRODUCIBLE.includes(part));
      },
    });
  }
  for (const rel of EVIDENCE_FILES) {
    const file = join(worktree.path, ...rel.split("/"));
    if (existsSync(file)) { mkdirSync(join(dest, "context"), { recursive: true }); cpSync(file, join(dest, ...rel.split("/"))); }
  }
  writeFileSync(join(dest, "worktree.json"), JSON.stringify({ path: worktree.path, branch: worktree.branch, head: worktree.head, base, integratedInto, archivedAt: new Date(now).toISOString() }, null, 2) + "\n");
  return dest;
}

/**
 * Reclaim what the report marks safe. A dry run unless `execute`. Every action
 * is re-checked against a fresh report first, so a worktree that changed
 * since the report is left alone.
 */
export function pruneWorktrees({ root, env = process.env, now = Date.now(), cwd = process.cwd(), execute = false, removeIntegrated = false }) {
  const report = worktreeReport({ root, env, now, cwd });
  if (!report.ok) return report;
  const actions = pruneActions(report, { removeIntegrated });
  if (!execute) return { ...report, executed: false, actions };
  const done = [];
  for (const action of actions) {
    try {
      if (action.kind === "tmp") {
        removeTree(action.path);
      } else if (action.kind === "deps") {
        const rel = posix(relative(action.worktree, action.path));
        if (lstatSync(action.path).isSymbolicLink() || !git(["check-ignore", "-q", "--", rel], { cwd: action.worktree }).ok) throw new Error("no longer an ignored directory");
        removeTree(action.path);
      } else if (action.kind === "remove") {
        const w = report.worktrees.find((x) => x.path === action.worktree);
        action.evidence = archiveEvidence(root, w, { now, base: report.base, integratedInto: w.integratedInto });
        // dependency trees first: git would walk them, and they are rebuilt anyway
        for (const d of w.deps ?? []) removeTree(d.path);
        for (const t of w.tmp ?? []) removeTree(t.path);
        const removed = git(["worktree", "remove", action.path], { cwd: root });   // never --force: Git re-checks cleanliness
        if (!removed.ok) throw new Error(removed.message);
      } else if (action.kind === "prune-metadata") {
        const pruned = git(["worktree", "prune"], { cwd: root });
        if (!pruned.ok) throw new Error(pruned.message);
      }
      done.push({ ...action, ok: true });
    } catch (error) {
      done.push({ ...action, ok: false, message: error.message });
    }
  }
  return { ...report, executed: true, actions: done, disk: diskCheck({ root, env }) };
}
