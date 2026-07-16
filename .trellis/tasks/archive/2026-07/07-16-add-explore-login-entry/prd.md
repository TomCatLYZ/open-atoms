# Add Explore login entry

## Goal

Make authentication discoverable from the public Explore page so visitors can
sign in or create an account without manually entering an auth URL.

## Background / Known Context

- `/explore` is intentionally public and is the application's root landing
  destination.
- `/login` and `/register` already render working email/password auth forms.
- `SiteHeader` obtains the current Supabase user, but when no user is present
  it only renders the Explore navigation item on both desktop and mobile.

## Requirements

- Show a visible sign-in action linked to `/login` to unauthenticated visitors
  in the shared site navigation.
- Show a visible account-creation action linked to `/register` to
  unauthenticated visitors in the shared site navigation.
- Render the actions in both the desktop sidebar and mobile header.
- Preserve the existing authenticated navigation and sign-out controls.

## Acceptance Criteria

- [ ] An anonymous visitor on `/explore` can navigate to `/login` without
      manually editing the URL.
- [ ] An anonymous visitor on `/explore` can navigate to `/register` without
      manually editing the URL.
- [ ] Both actions are usable on desktop and mobile navigation layouts.
- [ ] Authenticated navigation still exposes My projects and sign out, without
      duplicate auth actions.
- [ ] Relevant lint, typecheck, and tests pass.

## Out of Scope

- Adding OAuth providers, password recovery, or a different authentication
  method.
- Changing the existing post-login redirect behavior.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
