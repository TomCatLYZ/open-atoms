# user-owned supabase connections

## Goal

Let generated apps use the user's own Supabase project for production app data, while Atoms continues using the platform Supabase for control-plane data.

This gives users ownership of their production data and a realistic path to launch apps outside the prototype phase. Supabase should be an optional capability that appears only when an app needs durable backend features such as auth, database tables, storage, sharing, or cross-device sync.

## Background / Known Context

- Current platform data uses Supabase Auth, Postgres via Drizzle, and Storage buckets for snapshots/deployments.
- Generated apps already include a Supabase client skeleton in `templates/vite-react/src/lib/supabase.ts`.
- The generated-app template reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- Publish builds already inject `APP_BASE` through sandbox command envs; this is the natural place to also inject user app env.
- Current agent prompt says to use Supabase for backend needs, but does not distinguish platform Supabase from user-owned app Supabase.
- User goal: user-owned production data and launch readiness, not primarily reducing platform Supabase usage.

## Product Principles

- User Supabase is data-plane infrastructure for generated apps, not a replacement for Atoms' control-plane Supabase.
- Connecting Supabase is optional and need-based, not required at project creation.
- MVP should avoid storing user `service_role_key`.
- Automatic migrations are required for good UX, so MVP collects the user's Supabase Postgres connection string as the server-side migration credential and protects it as sensitive data.
- Users must review and approve each generated migration before the platform applies schema/RLS changes.
- Supabase OAuth / Management API integration is deferred to a later version.

## Requirements

- Platform Supabase remains responsible for Atoms accounts, projects, chat messages, agent runs, run events, snapshots, and deployments.
- Each Atoms project can optionally store a user-owned Supabase connection with:
  - Supabase project URL.
  - Supabase anon key.
  - A Supabase Postgres connection string that lets the platform apply SQL against the user's database.
  - Connection status metadata sufficient for UI display.
- Project owners can add, view masked, update, and remove the connection.
- Generated apps receive the user Supabase URL and anon key as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` during sandbox runs and publish builds.
- The agent prompt must instruct the coding agent:
  - Use user-owned Supabase for production app data when connected.
  - Ask the user before adding backend-dependent features if no user Supabase is connected.
  - Offer browser-local storage for prototype-only data when production persistence is not required.
  - Generate SQL/RLS migrations when tables or policies are needed.
  - Never use Atoms' platform Supabase credentials for generated app business data.
- The platform can apply generated SQL/RLS migrations automatically against the connected user Supabase project after explicit user confirmation.
- MVP requires explicit user approval for every migration apply; auto-apply for future migrations is out of scope.
- Applied migrations must be tracked so the same migration is not repeatedly executed on later runs.
- Migration failures must be visible in the workbench and should not silently leave the app in an unknown state.
- The workbench should expose connection state clearly enough that users understand whether the current app is using local-only data or their Supabase.
- A generated app with no backend needs should work without any Supabase connection.
- A generated app that needs production persistence should have a clear path to connect Supabase before or during generation.

## Non-Goals / Out of Scope

- Do not fully replace Atoms platform Supabase.
- Do not store user service-role keys in MVP.
- Do not provision Supabase projects on the user's behalf.
- Do not build full OAuth-based Supabase account linking in MVP unless chosen later as a separate scope.
- Do not auto-apply future migrations without per-migration user approval in MVP.
- Do not guarantee existing generated apps are automatically refactored to Supabase without an agent run.

## Acceptance Criteria

- [ ] A project owner can save and remove a user Supabase URL and anon key.
- [ ] Saved connection details are owner-scoped and unavailable to other users.
- [ ] Sandbox agent runs receive `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` only when a project connection exists.
- [ ] Publish builds receive the same env values so deployed apps keep working after publish.
- [ ] The system prompt clearly separates Atoms platform data from user app data.
- [ ] When the agent needs production persistence and no connection exists, it asks the user whether to connect Supabase or use local storage for now.
- [ ] Generated SQL/RLS migrations can be reviewed and automatically applied to the user's Supabase database.
- [ ] Applied migration versions/checksums are tracked per project connection.
- [ ] Failed migrations show a clear error and do not mark the migration as applied.
- [ ] Existing projects without a user Supabase connection continue to run, preview, and publish.
- [ ] Lint, typecheck, and relevant tests pass.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
