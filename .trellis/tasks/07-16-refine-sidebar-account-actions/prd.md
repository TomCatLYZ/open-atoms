# Refine sidebar account actions

## Goal

Give anonymous and authenticated users a consistent account-control area at
the bottom of the desktop sidebar, while preserving compact, recognizable
icon actions when the sidebar is collapsed or viewed on mobile.

## Background / Known Context

- `SiteHeader` currently mixes anonymous sign-in and registration links into
  the primary navigation.
- The sidebar collapse control only reaches the bottom when an authenticated
  user section is present.
- The desktop sidebar already hides `.sidebar-label` text when collapsed and
  uses `title` attributes for icon-only controls.

## Requirements

- Keep Explore and My projects as the only primary-navigation entries.
- Move anonymous sign-in and registration controls into the desktop sidebar's
  bottom account area, alongside the authenticated account area.
- Keep the desktop collapse control below the account area so it is always
  anchored at the lower-left edge.
- Display icons plus labels in the expanded desktop sidebar and icon-only
  actions with accessible names and tooltips in the collapsed sidebar.
- Use accessible icon actions for anonymous users in the mobile header.
- Preserve authenticated account details and sign-out behavior.

## Acceptance Criteria

- [ ] Anonymous login and registration controls are not part of primary
      navigation.
- [ ] The desktop sidebar's account controls and collapse control remain in
      the bottom area for both anonymous and authenticated users.
- [ ] Collapsed desktop sidebar controls retain accessible names and titles
      for sign in, create account, sign out, and collapse.
- [ ] Mobile anonymous controls use icons with accessible names.
- [ ] Existing authenticated project navigation and sign-out behavior remain
      available.
- [ ] Relevant lint, typecheck, and tests pass.

## Out of Scope

- Changing auth routes, auth providers, or the sign-in form.
- Adding a full mobile navigation drawer.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
