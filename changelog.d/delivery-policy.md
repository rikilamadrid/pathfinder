- **Opt-in delivery policy: `manual`, `autonomous-merge`, `autonomous-delivery`.**
  A project may record in `context/delivery-policy.md` (from the new
  `templates/delivery-policy.template.md`) one marker line,
  `<!-- pathfinder:delivery-policy <value> -->`, plus `Granted by:` and
  `Granted on:` lines naming who delegated it and when. `skills/ticket/SKILL.md`
  §Delivery policy is the one rule: no file, an unreadable or ambiguous file,
  an unknown value, or an ungranted delegation is `manual`, so existing
  projects behave exactly as before. The policy is read from the default
  branch at each merge or release decision, never from a ticket branch or
  working tree: the reader takes `--ref origin/<default-branch>` after a fetch
  and treats a missing ref, or a `Granted on:` date after today, as `manual`.
  A standing merge authorization in an orchestration run's approval covers
  merges for that run only and meets the same safeguards. The
  `integrator` and `orchestrator` roles, `orchestrate integrate`,
  `/ticket complete`, `kickstart-pathfinder`, `context/ai-interaction.md`, and
  the agent entry files defer to it. Under every policy branch protection and
  required checks are never bypassed, delegated merges need independent
  Tester PASS and green CI at the exact head, integration is serialized,
  diffs are privacy-checked, superseded pull requests are closed with an
  explanation, and history rewrites, data deletion, security, auth, secrets,
  CI or policy changes, and high-risk deployments still ask. An unasked
  release under `autonomous-delivery` ships only the merged commit whose
  required CI passed, only adds versions and tags (never moves or deletes
  one), and is verified at its destination before it is reported. New engine
  reader `skills/orchestrate/engine/delivery-policy.mjs`; the installer never
  ships a `context/delivery-policy.md`; `validate-kit.py` gains a
  `delivery-policy` rule; the orchestrator-mode prose the installer writes to
  `context/execution-mode.md` now names the exception. Nothing to do for a
  project that keeps `manual`.
- **`validate-kit.py`'s `no-junk-tracked` rule now matches at every depth.**
  Its patterns were plain pathspecs, so `__pycache__`, `Thumbs.db`, `._*` and
  `__MACOSX` were caught only at the repository root; they are now
  `:(glob)**/` patterns, with a test.
- **Delivery-policy reader ignores examples and stray grants.** A marker or
  grant inside fenced code or a commented-out block does not count, grant
  lines count only under `## Authorization`, and placeholder grantors such as
  `TBD.`, `-` or `nobody` are `manual`. A change to the rule or to any file
  that reads or enforces it is never merged autonomously, the reader runs from
  the default-branch checkout, and a delegated merge re-reads the policy after
  the pre-merge refresh.
