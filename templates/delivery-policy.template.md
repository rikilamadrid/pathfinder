# Delivery Policy

How much of merging and releasing this project delegates to agents. Agents read
this file by the rule in `skills/ticket/SKILL.md` §Delivery policy, from the
default branch, at every merge or release decision. No file means `manual`.

Copy this template to `context/delivery-policy.md` only when the human chooses
a policy other than `manual`, and commit it through the project's normal review.
Only the human sets or widens the policy.

The marker line below holds exactly one of:

- `manual` — a human approves every merge, release, and deployment. The default.
- `autonomous-merge` — an agent merges after independent QA, passing CI and
  integration checks. Releases and deployments still ask.
- `autonomous-delivery` — an agent merges, releases, deploys where the project
  documents a deployment, and verifies the delivery, without routine approval.

<!-- pathfinder:delivery-policy manual -->

## Authorization

Required for any value other than `manual`: who granted it, and the date, as
YYYY-MM-DD. Without both, or with either left `TBD`, the policy is `manual`.

- Granted by: TBD
- Granted on: TBD

## Also requires human approval

Operations this project gates on top of the ones every policy gates (listed in
`skills/ticket/SKILL.md` §Delivery policy), such as dependency major upgrades
or production deployments. One bullet each, or `None`.

- None
