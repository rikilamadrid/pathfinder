/**
 * The delivery policy, read the way `skills/ticket/SKILL.md` §Delivery policy
 * says and nowhere else.
 *
 * One file, `context/delivery-policy.md`, with one marker line:
 *
 *     <!-- pathfinder:delivery-policy autonomous-merge -->
 *
 * and, for any value other than `manual`, the authorization that grants it:
 *
 *     - Granted by: <who>
 *     - Granted on: <YYYY-MM-DD>
 *
 * Everything that is not exactly that is `manual`: no file, an unreadable
 * file, no marker, two markers, an unknown value, or a delegation nobody is
 * recorded as granting. The reading only ever falls toward asking the human,
 * never toward acting without one.
 *
 * Read it from the default branch, not from a ticket branch: a pull request
 * must not be able to grant itself the authority to merge. `--ref <ref>` reads
 * the file as committed at that ref.
 *
 *     node skills/orchestrate/engine/delivery-policy.mjs --ref <ref> [--root <dir>] [--json]
 *
 * The command requires `--ref`, normally `origin/<default-branch>` after a
 * fetch, so it is never answered from a ticket worktree's own copy. A date in
 * `Granted on:` after today is not a grant.
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DELIVERY_POLICIES = Object.freeze(["manual", "autonomous-merge", "autonomous-delivery"]);
export const DEFAULT_DELIVERY_POLICY = "manual";
export const DELIVERY_POLICY_PATH = "context/delivery-policy.md";

const MARKER_OPEN = /^<!--\s*pathfinder:delivery-policy\b/;
const MARKER = /^<!--\s*pathfinder:delivery-policy\s+(\S+)\s*-->$/;
const GRANTED_BY = /^(?:[-*]\s+)?Granted by:\s*(.*)$/i;
const GRANTED_ON = /^(?:[-*]\s+)?Granted on:\s*(.*)$/i;
const ALSO_ASK = /^##\s+Also requires human approval\s*$/i;
const PLACEHOLDER = /^(`?)(?:TBD|None|N\/A|\[.*\]|<.*>)?\1$/i;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(value, today) {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const real = date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
  return real && value <= today;
}

const strip = (value) => value.trim().replace(/^`(.*)`$/, "$1").trim();

function manual(present, recorded, problem, extra = {}) {
  return { present, recorded, policy: DEFAULT_DELIVERY_POLICY, grantedBy: null, grantedOn: null, alsoAsk: [], problem, ...extra };
}

/**
 * @param {string|null} content the file's contents, or null for no file
 * @returns {{present: boolean, recorded: string|null, policy: string,
 *   grantedBy: string|null, grantedOn: string|null, alsoAsk: string[], problem: string|null}}
 *   `policy` is the effective policy; `problem` names why a recorded value
 *   was not honoured, and is null when there is nothing to report.
 */
export function readDeliveryPolicy(content, { today = new Date().toISOString().slice(0, 10) } = {}) {
  if (content === null || content === undefined) return manual(false, null, null);
  const lines = String(content).split(/\r?\n/).map((line) => line.trim());

  const markers = lines.filter((line) => MARKER_OPEN.test(line));
  if (markers.length === 0) return manual(true, null, `${DELIVERY_POLICY_PATH} has no delivery-policy marker`);
  if (markers.length > 1) return manual(true, null, `${DELIVERY_POLICY_PATH} has ${markers.length} delivery-policy markers; exactly one is allowed`);
  const match = MARKER.exec(markers[0]);
  if (!match) return manual(true, null, `${DELIVERY_POLICY_PATH} has a malformed marker \`${markers[0]}\``);
  const recorded = match[1];
  if (!DELIVERY_POLICIES.includes(recorded)) {
    return manual(true, recorded, `\`${recorded}\` is not a delivery policy; the values are ${DELIVERY_POLICIES.join(", ")}`);
  }

  const by = lines.map((line) => GRANTED_BY.exec(line)).filter(Boolean).map((m) => strip(m[1]));
  const on = lines.map((line) => GRANTED_ON.exec(line)).filter(Boolean).map((m) => strip(m[1]));
  const grantedBy = by.length === 1 && !PLACEHOLDER.test(by[0]) ? by[0] : null;
  const grantedOn = on.length === 1 && validDate(on[0], today) ? on[0] : null;

  const alsoAsk = [];
  const start = lines.findIndex((line) => ALSO_ASK.test(line));
  if (start >= 0) {
    for (const line of lines.slice(start + 1)) {
      if (/^#{1,6}\s/.test(line)) break;
      const item = /^[-*]\s+(.*)$/.exec(line);
      if (item && !PLACEHOLDER.test(strip(item[1]))) alsoAsk.push(strip(item[1]));
    }
  }

  if (recorded === DEFAULT_DELIVERY_POLICY) {
    return { present: true, recorded, policy: recorded, grantedBy, grantedOn, alsoAsk, problem: null };
  }
  if (by.length > 1 || on.length > 1) {
    return manual(true, recorded, `\`${recorded}\` is recorded with more than one Granted by or Granted on line, so who granted it is ambiguous`, { alsoAsk });
  }
  if (!grantedBy || !grantedOn) {
    return manual(true, recorded, `\`${recorded}\` is recorded without a \`Granted by:\` name and a \`Granted on:\` YYYY-MM-DD date no later than today, so it is not authorised`, { alsoAsk });
  }
  return { present: true, recorded, policy: recorded, grantedBy, grantedOn, alsoAsk, problem: null };
}

/**
 * Read the project's policy file as committed at `ref`, normally
 * `origin/<default-branch>` after a fetch. There is deliberately no
 * working-tree reading: a working tree may be a ticket branch, and a ticket
 * branch must not be able to grant its own merge. No ref, or one that does
 * not resolve, is manual, reported; a ref without the file is absent.
 */
export function readDeliveryPolicyFile(root, { ref = null } = {}) {
  if (typeof ref !== "string" || ref.trim() === "") {
    return manual(false, null, `no ref was given, so ${DELIVERY_POLICY_PATH} was not read; read it at origin/<default-branch> after a fetch`);
  }
  if (ref.startsWith("-")) {
    return manual(true, null, `ref \`${ref}\` looks like an option, so ${DELIVERY_POLICY_PATH} was not read`);
  }
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: root, stdio: "pipe" });
  } catch {
    return manual(true, null, `ref \`${ref}\` could not be resolved, so ${DELIVERY_POLICY_PATH} could not be read`);
  }
  let content;
  try {
    content = execFileSync("git", ["show", `${ref}:${DELIVERY_POLICY_PATH}`], { cwd: root, stdio: "pipe", encoding: "utf8" });
  } catch {
    return readDeliveryPolicy(null);
  }
  return readDeliveryPolicy(content);
}

/** One line for a human: the effective policy, and why if it differs from the file. */
export function describeDeliveryPolicy(reading) {
  const source = reading.present ? DELIVERY_POLICY_PATH : `no ${DELIVERY_POLICY_PATH}`;
  const grant = reading.policy === DEFAULT_DELIVERY_POLICY ? "" : `, granted by ${reading.grantedBy} on ${reading.grantedOn}`;
  const why = reading.problem ? ` (${reading.problem}; treated as manual)` : "";
  return `delivery policy: ${reading.policy}${grant} — ${source}${why}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let root = process.cwd();
  let ref = null;
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--json") json = true;
    else if (args[i] === "--root" && args[i + 1]) root = resolve(args[(i += 1)]);
    else if (args[i] === "--ref" && args[i + 1]) ref = args[(i += 1)];
    else {
      console.error("usage: delivery-policy.mjs --ref <ref> [--root <dir>] [--json]");
      process.exit(2);
    }
  }
  if (!ref) {
    console.error("delivery-policy: --ref <ref> is required, normally origin/<default-branch> after a fetch; a working tree may be a ticket branch");
    process.exit(2);
  }
  const reading = readDeliveryPolicyFile(root, { ref });
  console.log(json ? JSON.stringify(reading, null, 2) : describeDeliveryPolicy(reading));
}
