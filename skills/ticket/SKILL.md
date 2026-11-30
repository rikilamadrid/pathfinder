---
name: ticket
description: Run one action of the ticket delivery loop — load, start, adversary, review, or complete.
argument-hint: load|start|adversary|review|complete [key]
---

# Ticket

The delivery loop, as one skill. The human names the action:

`/ticket load <ticket>`
`/ticket start`
`/ticket adversary`
`/ticket review`
`/ticket complete [<ticket>]`

## Process

1. Take the action from the invocation.
   If none was given, list the five actions below and stop.
   If it is not one of the five, say so, list them, and stop.
2. Read only `skills/ticket/actions/<action>.md` and follow it exactly.

## Actions

- `load` — prepare one ticket for execution. Resolves the ticket store, reads
  the ticket and its parent Feature spec, verifies every blocker, loads the
  minimum context the ticket names, and writes the session's workspace state.
- `start` — implement the loaded ticket, restating the pre-implementation
  summary before editing anything.
- `adversary` — optionally challenge one implemented ticket through bounded,
  reproducible experiments. It gives no verdict, changes no lifecycle status,
  and hands suspected defects to Tester.
- `review` — verify implemented work against the ticket and its parent Feature,
  and report findings. It changes no implementation and accepts nothing.
- `complete` — complete work the human has accepted, through the project's
  delivery workflow and its durable records, then name the tickets that are now
  ready.

## Lifecycle

A ticket's status holds the durable lifecycle state named in
`context/ai-interaction.md`. It lives in the ticket store — see
`skills/ticket/store.md`, which is where the store and ticket identity are
defined:

`Proposed` → `Ready` → `In Progress` → `Complete`

`Cancelled` and `Superseded` are terminal alternatives.

- `load` writes `Proposed` → `Ready`.
- `start` writes `Ready` → `In Progress`.
- `complete` writes `Complete`.
- `adversary` writes no status.
- `review` writes no status. Review is workflow activity, not lifecycle state.

The parent Feature's status is derived from its tickets, never maintained by
hand. `start` and `complete` are the only actions that write it, and each writes
it only as a consequence of the ticket transition it just made.

`context/current-ticket.md` is transient workspace state and records no status.

## Execution mode

A project records how Pathfinder runs it in `context/execution-mode.md`, on one
marker line:

`<!-- pathfinder:execution-mode <value> -->`

The values are `human-in-the-loop` and `orchestrator`. No file means
`human-in-the-loop`; every project installed before the file existed is one,
and nothing needs migrating. A file whose marker is missing or names anything
else is invalid: report it once, naming the file and the two values, and
proceed as `human-in-the-loop`. Never infer a mode from prose, the environment,
or the harness.

Every reader of the mode — the actions below, `whereami`, and the session
orientation handler — reads it this way, and nothing else restates it. In
`human-in-the-loop` mode nothing in this skill behaves differently from before
the file existed.

## Delivery policy

A project records how much of merging and releasing it delegates in
`context/delivery-policy.md`, created from
`templates/delivery-policy.template.md`, on one marker line:

`<!-- pathfinder:delivery-policy <value> -->`

- `manual` — a human approves every merge, release, and deployment. This is
  the default, and exactly the behaviour of a project with no file.
- `autonomous-merge` — merge without asking once every safeguard below holds.
  Releases and deployments still ask.
- `autonomous-delivery` — also release, deploy where the project documents a
  deployment, and verify the delivery, without routine approval.

Any value but `manual` needs a `Granted by:` line naming who granted it and a
`Granted on:` YYYY-MM-DD line, both under the file's `## Authorization`
heading. Anything else is `manual`: no file, an unreadable file, no marker or
more than one, an unknown value, or a missing, `TBD`, duplicated, or
misplaced grant. Report a file that was not honoured, once, and ask.
Never infer a policy from prose, an earlier conversation, a run approval, the
environment, or the harness. The one other way to delegate in advance is a
standing merge authorization the human explicitly includes in one
orchestration run's approval (`skills/orchestrate/actions/start.md`): it is
not a policy, covers that run's merges only, never a release, and never widens
a recorded policy.

A delegated merge stands in for the human's acceptance and merge approval of
that ticket only: the independent Tester PASS and the safeguards below are the
acceptance evidence, recorded on the pull request.

Read the policy from the remote default branch just fetched, never from a
working tree, ticket branch, or pull request, so a change cannot authorise its
own merge, and read it afresh at each merge or release decision:
`node skills/orchestrate/engine/delivery-policy.mjs --ref origin/<default-branch> --json`,
run from the default-branch checkout (fetched and fast-forwarded), never from a
ticket worktree, so a pull request cannot supply its own reader.
A `Granted on:` date after today is not a grant. Any merge delegated in advance,
by this policy or by a standing authorization in conversation, meets the same
safeguards.
Only the human sets or widens the policy. A change to the policy file, to this
rule, or to anything that reads or enforces it is never merged autonomously:
before a merge without asking,
`git diff --name-only <base>...<head> -- context/delivery-policy.md context/ai-interaction.md skills/ticket/SKILL.md skills/ticket/actions/complete.md skills/orchestrate/SKILL.md skills/orchestrate/actions/integrate.md skills/orchestrate/actions/start.md skills/orchestrate/engine/delivery-policy.mjs roles/integrator.md roles/orchestrator.md CLAUDE.md AGENTS.md templates/delivery-policy.template.md packages/create-pathfinder/src/kit.mjs .github/scripts/validate-kit.py`
must print nothing. Neither execution mode changes this reading, and in
human-in-the-loop mode the human still invokes every action.

Every policy keeps these safeguards, and none relaxes them:

- Respect branch protection and required checks: no admin, forced, or bypassed
  merge, no disabling a check or protection, no force-push to the default
  branch, and no merge while a required check is pending, failing, or skipped
  (on GitHub, `gh pr checks <pr> --required` exits 0 at the head to merge and
  lists no required check as skipped).
- Independent QA: a Tester PASS from a session other than the implementer's,
  at the pull request's exact current head.
- Passing checks: the project's final checks and required CI green at that head.
- Serialized integration with one owner: one merge at a time, by the session
  that owns integration; re-check every other candidate after each merge.
- Privacy: the diff, pull request, commits, and release notes carry no secrets,
  credentials, tokens, or personal data. Read the whole diff
  (`git diff <base>...<head>`) and the pull request body, and search both for
  personal absolute paths, emails, and key-shaped strings, for example
  `git diff <base>...<head> | grep -nE '/(Users|home)/[^/]+/|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}'`.
  Addresses at reserved example domains (`example.com`, `.org`, `.net`,
  `.invalid`) and `noreply` addresses are fixtures; any other hit stops
  delivery and goes to the human.
- Superseded pull requests are closed with a comment naming what superseded
  them and why, never silently.
- Each merge, release, or deployment made without asking records on its pull
  request or ticket the policy value, who granted it and when, the head SHA,
  and the evidence relied on. A failure stops and goes to the human; nothing is
  retried by weakening a check.

Under `autonomous-delivery`, a release or deployment made without asking also:

- follows the project's documented versioning, release, and deployment
  workflow; an undocumented or `TBD` step asks;
- releases exactly the merged default-branch commit whose required CI passed,
  re-read from the forge at that moment, never a local or unmerged commit;
- only adds a new version, tag, release, or package: it never moves, reuses,
  deletes, or overwrites an existing one, and a version that already exists
  stops and asks;
- passes the privacy check above on its release notes and published artifacts;
- is verified at its destination before it is reported: the tag resolves to
  that commit, and the release, package, or deployment is visible and serves
  that version. A failed or partial release or deployment stops and goes to
  the human as it stands; it is never repaired by deleting or re-tagging.

Under every policy, ask the human explicitly, for that exact operation, before:
rewriting Git history or force-pushing; deleting data or running a destructive
migration; deleting a branch, tag, release, or package other than a merged
ticket's own branch and worktree; merging a change that touches auth,
permissions, secrets, payments, or other security-sensitive code; a change to
CI, branch protection, release automation, the policy file, or the files that
read or enforce it (the diff check above); a production
deployment the project flags high-risk; a first public release; anything else
`context/ai-interaction.md` gates besides the delegated merges, releases, and
deployments; and anything the policy file lists under
`## Also requires human approval`.

## Full-suite reuse

A role may cite a full-suite run it made earlier instead of running the suite
again only when all of these hold: the same role made it, in the same session;
`HEAD` is unchanged and `git status --porcelain` was empty at that run and is
empty now; that run exited 0; and no dependency, lockfile, environment, or
install change has happened since. The citation is one line,
`suite: <command> | head <sha> | clean | exit 0 | <counts> | <UTC time>`.
A dirty tree is never reused. These always run fresh: focused tests after an
edit; any run after a change; a run by another role or in another session,
which is never cited; the Tester's own run at the Developer's head; Adversary
experiments; CI; `complete`'s final checks (its step 1), whether they run
pre-merge or post-merge; and any re-run after a failure.

## Rules

- Run the one action the human named. Do not continue into the next one.
- Read only that action's file. The other actions are not context for this work.
- One ticket at a time. A session that finishes a ticket stops there.
- Human authority is unchanged: approval, acceptance, merge, and release are
  the human's, whichever action is running. The human may delegate a ticket's
  acceptance and merge, and release, in advance only through §Delivery policy:
  a recorded policy, or a standing merge authorization in one orchestration
  run's approval.
