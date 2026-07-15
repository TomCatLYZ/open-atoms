# GitHub Spec Kit — research

## What it is

Spec-driven development toolkit: `/speckit.constitution` → `/speckit.specify` →
`/speckit.plan` → `/speckit.tasks` → `/speckit.implement`. Scaffolds
`.specify/{memory,scripts/bash,templates}` + `specs/[feature-id]/{spec,plan,tasks,
data-model,contracts,research}.md` into a repo.

## Why it doesn't fit installed as-is in this product's e2b sandbox

- CLI (`specify-cli`) requires Python 3.11+ and `uv`; the sandbox template
  (`atoms-vite-react-node20-pnpm`) is Node20/pnpm only. Would mean adding a Python
  runtime to the custom template build just for this.
- Requires a real git repo with feature branches — `packages/sandbox/src/
  snapshot.ts`'s `SNAPSHOT_EXCLUDES` explicitly drops `.git` from every snapshot;
  end-user projects here have no persisted git history at all.
- The `/speckit.*` commands are slash-command markdown templates meant to be typed
  by a human in an interactive CLI session. `apps/worker`'s agent is driven by a
  single system prompt + one queued user message per `query()` call — there's no
  interactive slash-command surface to hang these off of.

## What's worth keeping: the methodology, not the tooling

The valuable part is the sequencing discipline — write down *what/why* before
*how*, *how* before a task list, task list before code — not the specific Python
CLI or git-branch bookkeeping. This can be reproduced directly in
`apps/worker/src/systemPrompt.ts` + a lightweight multi-stage run structure:

1. Stage 1 (specify): agent writes a short `SPEC.md` into the project dir via the
   existing `write_file` tool — user stories + acceptance criteria, no
   implementation detail.
2. Stage 2 (plan): agent writes `PLAN.md` — tech choices, file-level breakdown.
3. Stage 3 (tasks): agent writes `TASKS.md` — ordered checklist.
4. Stage 4 (execute): agent works through `TASKS.md`, checking items off.

All four stages reuse the *same* 5 existing sandbox tools
(`read_file`/`write_file`/`list_directory`/`run_command`/`expose_port|`) — no new
tool surface needed for this part. The spec/plan/task files live under
`PROJECT_DIR`, so they're captured by the normal end-of-run snapshot and show up
in the workbench's read-only Code tab for free (`apps/web/src/lib/
snapshot-files.ts`) — no separate viewer needed.

## Real cost: turn/time budget

Current hard limits (`apps/worker/src/config.ts`): `DEFAULT_MAX_TURNS = 50`,
`DEFAULT_RUN_TIMEOUT_MS = 10 * 60_000`. A specify→plan→tasks→execute run
necessarily spends turns "thinking on paper" before any code exists, on top of the
same execution work a direct-to-code run would do. For a trivial edit ("change the
button color") this discipline is pure overhead with no payoff — this is the
central design question left open for the user (see PRD Open Questions).
