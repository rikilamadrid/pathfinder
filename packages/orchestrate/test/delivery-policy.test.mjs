/**
 * The delivery policy reader. Every reading that is not an exact, authorised
 * delegation must come back `manual`: the default is what keeps an adopter
 * who never wrote the file exactly where they were.
 */

import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_DELIVERY_POLICY,
  DELIVERY_POLICIES,
  DELIVERY_POLICY_PATH,
  describeDeliveryPolicy,
  readDeliveryPolicy,
  readDeliveryPolicyFile,
} from "../../../skills/orchestrate/engine/delivery-policy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT = join(HERE, "..", "..", "..");
const ENGINE = join(KIT, "skills", "orchestrate", "engine", "delivery-policy.mjs");
const TEMPLATE = join(KIT, "templates", "delivery-policy.template.md");

const granted = (value, extra = "") =>
  `# Delivery Policy\n\n<!-- pathfinder:delivery-policy ${value} -->\n\n## Authorization\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n${extra}`;

const scratch = [];
after(() => { for (const dir of scratch) rmSync(dir, { recursive: true, force: true }); });
function project() {
  const dir = mkdtempSync(join(tmpdir(), "pathfinder-delivery-policy-"));
  scratch.push(dir);
  return dir;
}

describe("delivery policy: the default is manual", () => {
  it("names three policies and defaults to manual", () => {
    assert.deepEqual([...DELIVERY_POLICIES], ["manual", "autonomous-merge", "autonomous-delivery"]);
    assert.equal(DEFAULT_DELIVERY_POLICY, "manual");
    assert.equal(DELIVERY_POLICY_PATH, "context/delivery-policy.md");
  });

  it("no file is manual with nothing to report", () => {
    const reading = readDeliveryPolicy(null);
    assert.equal(reading.present, false);
    assert.equal(reading.policy, "manual");
    assert.equal(reading.problem, null);
  });

  it("the shipped template records manual", () => {
    const reading = readDeliveryPolicy(readFileSync(TEMPLATE, "utf8"));
    assert.equal(reading.recorded, "manual");
    assert.equal(reading.policy, "manual");
    assert.equal(reading.problem, null);
  });

  const manualCases = [
    ["empty file", ""],
    ["prose only", "# Delivery Policy\n\nWe merge autonomously.\n"],
    ["unknown value", granted("autopilot")],
    ["malformed marker", "<!-- pathfinder:delivery-policy autonomous-merge\n- Granted by: x\n- Granted on: 2026-11-30\n"],
    ["two markers", `${granted("autonomous-merge")}\n<!-- pathfinder:delivery-policy autonomous-delivery -->\n`],
    ["two identical markers", `${granted("autonomous-merge")}\n<!-- pathfinder:delivery-policy autonomous-merge -->\n`],
    ["marker quoted inline", "Set `<!-- pathfinder:delivery-policy autonomous-merge -->` to opt in.\n- Granted by: x\n- Granted on: 2026-11-30\n"],
    ["no grant", "<!-- pathfinder:delivery-policy autonomous-merge -->\n"],
    ["grantor TBD", "<!-- pathfinder:delivery-policy autonomous-merge -->\n- Granted by: TBD\n- Granted on: 2026-11-30\n"],
    ["grantor placeholder", "<!-- pathfinder:delivery-policy autonomous-delivery -->\n- Granted by: `[name]`\n- Granted on: 2026-11-30\n"],
    ["date missing", "<!-- pathfinder:delivery-policy autonomous-merge -->\n- Granted by: the maintainer\n"],
    ["date not ISO", "<!-- pathfinder:delivery-policy autonomous-merge -->\n- Granted by: the maintainer\n- Granted on: 30/11/2026\n"],
    ["date impossible", "<!-- pathfinder:delivery-policy autonomous-merge -->\n- Granted by: the maintainer\n- Granted on: 2026-02-30\n"],
    ["date in the future", "<!-- pathfinder:delivery-policy autonomous-merge -->\n- Granted by: the maintainer\n- Granted on: 2999-01-01\n"],
    ["two grantors", `${granted("autonomous-merge")}- Granted by: someone else\n`],
    ["grant outside Authorization", "<!-- pathfinder:delivery-policy autonomous-merge -->\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["grant under always-ask", "<!-- pathfinder:delivery-policy autonomous-merge -->\n\n## Also requires human approval\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["second grant under always-ask", `${granted("autonomous-merge")}\n## Also requires human approval\n\n- Granted by: the maintainer\n`],
    ["marker in a code fence", "# P\n\n```markdown\n<!-- pathfinder:delivery-policy autonomous-merge -->\n```\n\n## Authorization\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["marker in a commented-out block", "# P\n\n<!--\n<!-- pathfinder:delivery-policy autonomous-merge -->\n-->\n\n## Authorization\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["grant in a code fence", "<!-- pathfinder:delivery-policy autonomous-merge -->\n\n## Authorization\n\n```\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n```\n"],
    ["grantor TBD.", granted("autonomous-merge").replace("the maintainer", "TBD.")],
    ["grantor dash", granted("autonomous-merge").replace("the maintainer", "-")],
    ["comment opened mid-line", "# P\n\nnote <!--\n<!-- pathfinder:delivery-policy autonomous-merge -->\n-->\n\n## Authorization\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["marker in an indented code block", "# P\n\n    <!-- pathfinder:delivery-policy autonomous-merge -->\n\n## Authorization\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["unclosed fence", `${granted("autonomous-merge")}\n\`\`\`\nexample\n`],
    ["unclosed comment", `${granted("autonomous-merge")}\n<!-- draft\n`],
    ["second comment left open on a line", "# P\n\n<!-- a --> <!-- b\n<!-- pathfinder:delivery-policy autonomous-merge -->\n-->\n\n## Authorization\n\n- Granted by: the maintainer\n- Granted on: 2026-11-30\n"],
    ["grantor nobody", granted("autonomous-merge").replace("the maintainer", "nobody")],
  ];
  for (const [name, content] of manualCases) {
    it(`${name} is manual, and says why`, () => {
      const reading = readDeliveryPolicy(content);
      assert.equal(reading.policy, "manual");
      assert.equal(reading.present, true);
      assert.ok(reading.problem, "a reading that was not honoured names its problem");
      assert.match(describeDeliveryPolicy(reading), /treated as manual/);
    });
  }
});

describe("delivery policy: an authorised delegation", () => {
  for (const value of ["autonomous-merge", "autonomous-delivery"]) {
    it(`${value} with a grant is honoured, with who and when`, () => {
      const reading = readDeliveryPolicy(granted(value));
      assert.equal(reading.policy, value);
      assert.equal(reading.grantedBy, "the maintainer");
      assert.equal(reading.grantedOn, "2026-11-30");
      assert.equal(reading.problem, null);
      assert.equal(describeDeliveryPolicy(reading), `delivery policy: ${value}, granted by the maintainer on 2026-11-30 — ${DELIVERY_POLICY_PATH}`);
    });
  }

  it("tolerates CRLF, padding, and backticked values", () => {
    const reading = readDeliveryPolicy("# P\r\n  <!--  pathfinder:delivery-policy   autonomous-merge  -->  \r\n## Authorisation\r\nGranted by: `ops lead`\r\nGranted on: `2026-01-31`\r\n");
    assert.equal(reading.policy, "autonomous-merge");
    assert.equal(reading.grantedBy, "ops lead");
    assert.equal(reading.grantedOn, "2026-01-31");
  });

  it("keeps nested always-ask bullets", () => {
    const reading = readDeliveryPolicy(granted("autonomous-merge", "\n## Also requires human approval\n\n- deployments\n    - to production\n\t- schema drops\n"));
    assert.deepEqual(reading.alsoAsk, ["deployments", "to production", "schema drops"]);
  });

  it("reads the project's additional always-ask items", () => {
    const reading = readDeliveryPolicy(granted("autonomous-delivery", "\n## Also requires human approval\n\n- dependency major upgrades\n- None\n- schema migrations\n\n## Notes\n\n- not an item\n"));
    assert.deepEqual(reading.alsoAsk, ["dependency major upgrades", "schema migrations"]);
  });
});

describe("delivery policy: the file and the command", () => {
  it("never reads the working tree: without a ref it is manual, and says why", () => {
    const root = project();
    mkdirSync(join(root, "context"));
    writeFileSync(join(root, DELIVERY_POLICY_PATH), granted("autonomous-delivery"));
    for (const options of [undefined, {}, { ref: null }, { ref: "" }, { ref: "  " }]) {
      const reading = readDeliveryPolicyFile(root, options);
      assert.equal(reading.policy, "manual");
      assert.match(reading.problem, /no ref was given/);
    }
    const option = readDeliveryPolicyFile(root, { ref: "--output=x" });
    assert.equal(option.policy, "manual");
    assert.match(option.problem, /looks like an option/);
  });

  it("--ref reads the committed default branch, not the working tree", () => {
    const root = project();
    const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe", encoding: "utf8" });
    git("init", "--quiet", "--initial-branch=main");
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "Test");
    writeFileSync(join(root, "README.md"), "x\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "init");
    mkdirSync(join(root, "context"));
    writeFileSync(join(root, DELIVERY_POLICY_PATH), granted("autonomous-delivery"));
    // A ticket branch granting itself autonomy is not what main records.
    assert.equal(readDeliveryPolicyFile(root, { ref: "main" }).policy, "manual");
    assert.equal(readDeliveryPolicyFile(root, { ref: "main" }).present, false);
    const missing = readDeliveryPolicyFile(root, { ref: "no-such-ref" });
    assert.equal(missing.policy, "manual");
    assert.match(missing.problem, /could not be resolved/);
    git("add", ".");
    git("commit", "--quiet", "-m", "grant");
    assert.equal(readDeliveryPolicyFile(root, { ref: "main" }).policy, "autonomous-delivery");
  });

  it("a grant dated today is honoured; tomorrow is not", () => {
    const content = "<!-- pathfinder:delivery-policy autonomous-merge -->\n## Authorization\n- Granted by: x\n- Granted on: 2026-11-30\n";
    assert.equal(readDeliveryPolicy(content, { today: "2026-11-30" }).policy, "autonomous-merge");
    assert.equal(readDeliveryPolicy(content, { today: "2026-11-29" }).policy, "manual");
  });

  it("the command refuses without --ref, so a ticket worktree's copy is never the answer", () => {
    const root = project();
    mkdirSync(join(root, "context"));
    writeFileSync(join(root, DELIVERY_POLICY_PATH), granted("autonomous-delivery"));
    const refused = spawnSync(process.execPath, [ENGINE, "--root", root, "--json"], { encoding: "utf8" });
    assert.equal(refused.status, 2);
    assert.equal(refused.stdout, "");
    assert.match(refused.stderr, /--ref <ref> is required/);
  });

  it("prints a line, or JSON, and exits 0", () => {
    const root = project();
    execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: root });
    execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=T", "commit", "--quiet", "--allow-empty", "-m", "init"], { cwd: root });
    const line = spawnSync(process.execPath, [ENGINE, "--root", root, "--ref", "main"], { encoding: "utf8" });
    assert.equal(line.status, 0, line.stderr);
    assert.equal(line.stdout.trim(), `delivery policy: manual — no ${DELIVERY_POLICY_PATH}`);
    const json = spawnSync(process.execPath, [ENGINE, "--root", root, "--ref", "main", "--json"], { encoding: "utf8" });
    assert.equal(JSON.parse(json.stdout).policy, "manual");
    const bad = spawnSync(process.execPath, [ENGINE, "--nonsense"], { encoding: "utf8" });
    assert.equal(bad.status, 2);
  });
});
