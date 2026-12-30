---
name: impersonation-mirror
description: The admin impersonation view is a copy of the employee mobile app — any change to apps/mobile/src must be ported to apps/web/app/(app)/admin/impersonation. Read before editing any mobile screen, component, util, context or CSS rule, and before adding a new one; also read when a mobile fix looks done, to check whether the twin still matches.
---

# Change the mobile app, change impersonation too

`Admin → Impersonare utilizator` shows the admin what an employee sees. It is not a
shared component tree — it is a copy. Editing only the mobile side leaves the admin
looking at a stale app, and nothing fails to build to tell you.

Every mobile change ships with its impersonation twin, in the same commit.
The `pre-push-check` skill lists the mobile files whose twin was left behind.

## The map

| mobile | impersonation |
| --- | --- |
| `apps/mobile/src/components/X.tsx` | `apps/web/app/(app)/admin/impersonation/screens/X.tsx` |
| `apps/mobile/src/components/skeletons/` | `.../impersonation/screens/skeletons/` |
| `apps/mobile/src/utils/` | `.../impersonation/utils/` |
| `apps/mobile/src/context/` | `.../impersonation/context/` |
| `apps/mobile/src/hooks/` | `.../impersonation/hooks/` |
| `apps/mobile/src/index.css` | `.../impersonation/impersonation.css` |

CSS counts. The screens are styled by hand-written class names, not Tailwind, and
`impersonation.css` is a separate copy of the same rules — a new class added to
`index.css` renders unstyled in impersonation until it is copied over.

## What stays different

Port the change, not these things:

- **Data access.** Mobile calls `@fabxpert/shared` directly; impersonation calls
  `../impersonationApi`, which injects the impersonated `personId` and maps the
  employee `/mine` endpoints onto the admin ones. A new mobile endpoint call usually
  needs a new wrapper there.
- **Write confirmations.** `TimeEntry`, `TimesheetEdit` and `LeaveRequestForm` gate
  every save, delete and cancel behind `requestImpersonationConfirm(...)` — the
  admin is acting as someone else. Keep the gate when porting a submit path, as the
  first `await`, and leave the form as it was when the admin answers "Nu".
- **Sign out.** Mobile's `AppHeader` logs out; the impersonation one only closes the
  impersonation view.
- **Cross-app imports.** Impersonation may reach into `@/components/...` for things
  the web app already has (for example `FinisajBadge`) instead of keeping a local copy.
- **Module-level state.** Mobile's lookup cache shares one in-flight page-1
  request through a module-level promise. The twin does not: the module outlives
  the modal, so it could hand one person's pontaje to the next person opened.
  Keep anything module-level out of the twin, or key it by person.

The assembly pieces are read-only in `TimesheetEdit` on both sides: workers
cannot edit them on purpose (see the `assemblies-mobile-flow` memory), and the
admin changes them from the Pontaje day panel on the web, not from here.

Polls and notifications (`polls/`, `notifications/`) have no twin yet. Whether
the admin should see them, and answer as the employee, is still open (see
`.claude/review-follow-ups.md`, section 6).

Everything else — markup, state, labels, validation, class names — should read the same
in both files.

## Working order

1. Make the change in `apps/mobile/src`.
2. Apply the same change to the twin under `impersonation/`, adapting only the
   points above.
3. Copy any new or edited CSS rule into `impersonation.css`.
4. Diff the pair and read what is left:

```bash
diff apps/web/app/\(app\)/admin/impersonation/screens/MyTimesheets.tsx apps/mobile/src/components/MyTimesheets.tsx
```

Only the intentional differences should show. If a screen has no twin yet
(`FinisajBadge` lives only on mobile), decide whether impersonation needs one rather
than assuming it does not.

## New screens

A new mobile screen needs its copy, its entry in `TimesheetFlow`/the impersonation
router, its styles in `impersonation.css`, and its API calls routed through
`impersonationApi.ts`.
