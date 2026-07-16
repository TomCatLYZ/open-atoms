# Implementation Checklist

- [x] Load frontend/backend/shared pre-development guidance and inspect
  existing UI, snapshot, routing, and test patterns.
- [x] Add snapshot mutation support with strict path/content validation and
  focused tests.
- [x] Add the owner-scoped file-save endpoint, including run-conflict checks
  and sandbox invalidation.
- [x] Update the Code tab with editable text content, explicit save state,
  and accessible controls.
- [x] Emit an early durable worker run event and refine client queued and
  initializing state presentation.
- [x] Add the public published-project query and `/explore` page, exempted
  from auth middleware, then link it from the shared navigation.
- [x] Refresh shared styling, dashboard, project cards, and workbench layout
  within existing component conventions.
- [x] Move desktop primary navigation to a sidebar and make Explore the
  default route while retaining a compact mobile navigation.
- [x] Add a desktop sidebar collapse control and responsive content offset.
- [x] Add or update focused tests for behavior changes and run quality gates.

## Validation

- `pnpm --filter @atoms/web test`
- `pnpm --filter @atoms/web lint`
- `pnpm --filter @atoms/web typecheck`
- `pnpm --filter @atoms/web build`
- Any affected package tests/typechecks identified during implementation.

## Review Gates

- Before implementation: verify this plan preserves snapshot authority and
  does not expose private data through the public directory.
- Before completion: verify desktop and mobile UI states, owner-only write
  authorization, SSE replay behavior, and public-route middleware behavior.
