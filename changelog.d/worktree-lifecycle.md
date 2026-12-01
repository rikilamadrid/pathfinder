- **Worktree lifecycle: `orchestrate worktrees` and `worktrees prune`.**
  `worktrees` reports every linked worktree: clean or not, integrated
  (HEAD reachable from the default branch, local or the remote's) or not,
  pushed (shown, never counted as safe; a repository without a remote has
  nothing pushed), last activity, reproducible dependency trees, temporary
  folders (`.pathfinder/tmp`, `.pathfinder/review/tmp`) and sizes, orphan
  folders under `.pathfinder/worktrees/` that Git no longer knows, and free
  space. `worktrees prune` is a dry run until `--execute`: it removes
  temporary folders untouched for `tmp-hours` and the ignored dependency
  trees of worktrees inactive for `inactive-days`; with `--remove-integrated`
  it also removes clean, integrated, inactive worktrees that hold no
  non-reproducible ignored file, after archiving their `.pathfinder/`
  evidence, state file and branch/HEAD to
  `.pathfinder/archive/worktree-evidence-<date>/<name>/`. It never deletes a
  branch, never uses `--force`, never removes an orphan, and re-checks every
  action against a fresh report. Thresholds: `<!-- pathfinder:worktrees
  inactive-days=7 tmp-hours=24 -->` in `context/execution-mode.md`, or
  `PATHFINDER_WORKTREE_INACTIVE_DAYS` / `PATHFINDER_WORKTREE_TMP_HOURS`.
  Reports run `git status` with `GIT_OPTIONAL_LOCKS=0` so they never make an
  idle worktree look active.
- **Review runs get their own temporary folder.** `scratch new` creates
  `<run>/tmp`, prints it (and returns it as `tmp` in `--json`), and `scratch
  done` reclaims it with the run's dependency trees. The Adversary and Tester
  actions now say to point `TMPDIR`, `TMP` and `TEMP` there (or leave the
  system default), never at a folder inside the worktree.
