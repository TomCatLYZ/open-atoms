# user-owned supabase connections

## Implementation Checklist

- [x] Add DB schema and migration for project Supabase connections and migration records.
- [x] Add encryption/decryption utility for stored user Supabase Postgres connection strings.
- [x] Add shared validation for Supabase connection input.
- [x] Add owner-scoped API routes to get, save, and delete project Supabase config.
- [x] Add a compact workbench UI control/dialog for connection state and editing.
- [x] Load connection state into the project workbench page.
- [x] Update worker run processing to load project connection and make env available in sandbox.
- [x] Update worker/agent contract so generated Supabase migrations are written to `supabase/migrations/*.sql`.
- [x] Add migration discovery from project snapshots or sandbox files.
- [x] Add owner-scoped migration review/apply API.
- [x] Add server-side SQL execution against the user's migration database URL with transaction handling and applied/failed tracking.
- [x] Require an explicit user action before each pending migration is applied.
- [x] Update publish processing to pass `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to `pnpm build`.
- [x] Update system prompt to define the control-plane/data-plane boundary and ask-user behavior.
- [x] Add tests for validation, API ownership, and prompt/env behavior where practical.
- [x] Update README/env docs if behavior or setup expectations change.

## Validation

- `pnpm lint`
- `pnpm typecheck`
- Targeted tests for changed packages.
- Manual smoke:
  - Project with no connection still previews and publishes.
  - Project with connection gets env values in preview.
  - Project with connection can apply a simple migration to a test Supabase database.
  - Published app receives the same env values.
  - Non-owner cannot read/update/delete another project's connection.

## Review Gates

- MVP decision: place the connection editor in the workbench top production/publish area as a `Supabase` status button/dialog; do not create a full settings page yet.
- MVP decision: use user-provided Supabase Postgres connection string; defer Supabase OAuth / Management API integration to V2.
- MVP decision: require user approval every time; defer auto-apply to a future task.
