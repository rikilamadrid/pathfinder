---
title: Human approval
description: The actions an agent stops and asks about, where that list lives, and why nothing enforces it.
---

Pathfinder's central claim is that the agent proposes and you decide. That claim
becomes specific in three places, and they are not the same thing. Confusing them is
easy, and it matters, because each one is changed by editing a different file.

## Operations that require approval

Things the agent would otherwise carry out. It stops and asks first:

- dependencies or build-tool changes,
- architecture migrations,
- database, auth, payment, secrets, or security-sensitive changes,
- destructive commands or file deletion,
- rewriting Git history,
- commits, merges, releases, and deployments,
- adopting prototype code into production,
- writes that leave your repository, such as items on a shared work tracker.

This list is declared in [`context/ai-interaction.md`](/context/ai-interaction/) — a
markdown file the installer copied into your project, which you own. That is the
whole design. Widen it, narrow it, or pre-approve parts of it, and the change takes
effect because agents read the file. Nothing has to be reconfigured, and no setting
lives somewhere you cannot see.

If your project pre-approves dependency installs, say so there. If it requires
approval for anything touching a payment path, say that instead. The default list is
a starting point, not a policy you inherited.

## Decisions that stay yours

Not operations the agent pauses on — choices it never makes:

- product and MVP scope,
- technology stack and architecture,
- database, authentication, APIs, and infrastructure,
- prototype direction, and whether prototype code is ever adopted,
- reconstruction choices derived from an external reference,
- Git and delivery workflow.

These are not governed by `ai-interaction.md`, and editing that file does not hand
any of them over. They are decisions, recorded in
`context/project-overview.md` once you have made them.

## What the documented workflow governs

Git and delivery sit slightly apart from both lists. You choose the workflow; an
agent then *follows* what `context/project-overview.md` documents, without asking
each time — and asks when that policy is still [`TBD`](/concepts/decision-states/)
rather than picking one.

So a commit still stops for approval, because committing is an operation on the
first list. Which branch it goes on does not, because you already answered that.

## Delegating merge and release

Merging and releasing are on the first list, and by default they stay there. A
project can move some of that authority to agents in advance, deliberately and in
writing, by committing `context/delivery-policy.md` from
`templates/delivery-policy.template.md`. It holds one marker line and the grant:

```markdown
<!-- pathfinder:delivery-policy autonomous-merge -->

## Authorization

- Granted by: <who granted it>
- Granted on: 2026-11-30
```

| Policy | What an agent may do without asking |
| --- | --- |
| `manual` | Nothing. Every merge, release, and deployment asks. The default. |
| `autonomous-merge` | Merge after independent QA, passing CI, and integration checks. Releases still ask. |
| `autonomous-delivery` | Also release, deploy where the project documents a deployment, and verify the delivery. A release ships only the merged commit whose required CI passed and only adds new versions and tags. |

The reading only falls toward asking. No file, an unknown value, two markers, or a
delegation without a named grantor and a date are all `manual`. Agents read the file
from the default branch at each merge or release decision, so a pull request
cannot grant its own merge, and a policy survives new sessions and harness changes
because it is a committed file rather than something said in a chat. A
[standing merge authorization](/guides/execution-modes/#orchestrator) in an orchestration
run's approval is the said-in-a-chat version: it covers merges for that run only,
never a release, and meets every safeguard below.

Some things stay on the first list under every policy: branch protection and
required checks are never bypassed; every delegated merge needs an independent
Tester PASS and green CI at the exact head, merges one at a time, and a privacy
check of the diff; superseded pull requests are closed with an explanation; and
history rewrites, data deletion, security, auth, or secrets changes, changes to CI
or to the policy itself, high-risk production deployments, and anything you add
under `## Also requires human approval` still ask. The complete rule is
[`ticket`](/skills/ticket/) §Delivery policy.

## Recommendations are proposals, not silent decisions

An agent may recommend any of these, with reasoning, evidence, and alternatives.
[`debate-me`](/skills/debate-me/) makes the distinction explicit by labelling every
choice `recommended` and refusing to write approved context until you answer.

The inverse rule matters as much: an agent should say which parts of what it just
told you are facts, which are recommendations, and which are assumptions. A
recommendation presented as a finding is a decision made without you.

## Nothing enforces any of this

Worth saying plainly. There is no runtime, no hook, and no permission system. These
are rules written in markdown, and an agent that ignores them will succeed at
ignoring them.

What the kit gives you is narrower and still useful: the boundary is written down,
in your repository, in a file you can read in one sitting and change in one line. When an
agent crosses it, you have something specific to point at — and pointing at a rule
is what makes the correction stick for the rest of the session.

## Related

[Decision states](/concepts/decision-states/) cover the other half: `TBD` marks a
decision that is yours and has not been made yet, and an agent must not resolve one
quietly while doing something else. [The workflow](/guides/workflow/) marks each
approval point on the loop where it happens.
