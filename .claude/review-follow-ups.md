# Code review follow-ups

Findings from the section-by-section code review that were left for later on
purpose. Each one needs a decision or a production check before it can be
fixed, so none of them is a quick edit. When one is done, delete its entry.

Sections: 1 Foundation and security · 2 Timesheets · 3 Overtime and leave ·
4 Projects, assemblies, panou · 5 Reports and accounting document ·
6 Mobile + impersonation · 7 Everything else.

Reviewed: all seven sections (the last on 18 Dec 2026). What is left is the
cross-cutting work at the end.

## Section 1 — Foundation and security (reviewed 4 Oct 2026)

Already fixed in that pass: deleted accounts could still sign in, the login
timing leak, the unvalidated login body, email capitalisation on new accounts,
and the unparsable `DATABASE_URL` crash at startup.

### 🟡 No attempt limit on login

`POST /auth/login` can be tried without limit — there is no throttler in the API.

- Fix: `@nestjs/throttler` on the login route.
- Decide first: the thresholds, and how the real client IP is read behind the
  Vercel `/api` proxy and Railway. Without that every user shares one IP and
  they all get locked out together.

### 🟡 Auth cookie is `SameSite=None` in production

`authCookieOptions` in `apps/api/src/auth/auth.service.ts` sets `None` for
cross-origin use, but web and mobile now go through the same-origin `/api`
proxy. With `None`, another site can submit a form POST carrying the admin's
cookie; Nest parses urlencoded bodies and CORS does not stop the request from
running. Reach is limited to POST routes with no body or a strings-only body
(forced logout, creating companies/activities).

- Fix: `SameSite=Lax`, or an `Origin` check on non-GET requests.
- Check first: that all production traffic, web and mobile, really goes
  through `/api`. If any client still calls Railway directly, `Lax` signs
  everyone on it out.

### 🟡 Changing a password does not end existing sessions

Tokens are stateless and an employee's lasts 365 days; logout only clears the
cookie. A lost phone stays signed in after a password reset — deactivating the
account is the only way out today.

- Fix: a `tokenVersion` column on `User`, put in the JWT and compared in
  `JwtStrategy`; bumped on password change (and on logout, if wanted).
- Needs: a migration.

### 🟡 Existing emails are not lowercased

New and edited accounts are stored lowercase and login ignores capitals in what
is typed, but an account saved earlier with capitals still only signs in when
the address is typed exactly as stored.

- Fix: a migration running `UPDATE users SET email = lower(trim(email))`, then
  drop the "as typed" fallback in `AuthService.login`.
- Check first, on production: no two accounts differ only by capitals. The
  migration runs on deploy and a unique violation would fail it.

### 🟢 `RolesGuard` allows by default

A route with no `@Roles` is open to any signed-in user
(`apps/api/src/auth/guards/roles.guard.ts`). Every controller has a class-level
`@Roles` today except notifications (intended) and auth, but a new controller
that forgets it is open to employees.

- Fix: deny when no roles are declared, and mark the "any signed-in user"
  routes explicitly.

### 🟢 Dead `sub` fallback in `CurrentUser`

`apps/api/src/auth/decorators/current-user.decorator.ts` falls back to
`request.user.sub`, which `JwtStrategy` never sets. Cosmetic.

### 🟢 Typecheck errors in stream e2e specs

`pnpm --filter @fabxpert/api typecheck` reports 8 errors, all in
`project-availability-stream`, `project-role-visibility` and `timesheet-stream`
e2e specs (supertest stream types, unused `res`). They predate the review.

### Unexplained

The new "login with a missing or non-text field → 400" test got a 404 once, on
its first run, and has passed on every run since with no code change. Worth a
look if it shows up again.

## Section 2 — Timesheets (reviewed 4 Oct 2026)

Already fixed in that pass: the day panel wiping assemblies while the activity
lookup was not loaded, marks lost after a project change in the day panel,
notes that could not be cleared, a half-saved day leaving the list stale, edits
refused once the entry's activity or project was retired, an impossible date
answering 500, lookups asking for 500 rows of a 200-row page, and the calendar
showing an older response.

### 🟡 Work dates depend on the server's timezone

A work date is stored as "server-local midnight" (`packages/shared/src/workDate.ts`),
and "today" is taken from the server's clock.

Confirmed on 4 Oct 2026: the Railway service has no `TZ` variable, and every
`workDate` in production reads `00:00:00` — production runs on UTC and stores
UTC midnight. A machine on Romanian time stores the same day as `21:00Z` of the
day before, which is why the xlsx export is a day early in local dev (measured).

What is wrong in production today: between 00:00 and 03:00 Romanian time (02:00
in winter) the server's "today" is still yesterday — the `today` period, "nu au
pontat azi" and the default date of an entry.

- Fix, storage: always build and read a work date as UTC midnight (`Date.UTC`,
  `getUTC*`), whatever the server's timezone. Production data already has this
  shape, so no production migration. The dev database holds `21:00Z`/`22:00Z`
  rows and needs correcting or re-seeding.
- Fix, "today": compute it explicitly in `Europe/Bucharest` — the app is only
  used in Romania — in one place, instead of from the server clock.
- Do not set `TZ=Europe/Bucharest` on Railway as a shortcut: new rows would
  stop grouping with existing ones for the same day, and "nu au pontat" compares
  the date exactly.
- Scope: `workDate.ts` is shared with leave and overtime, so do this as its own
  task after section 3 has been reviewed. A Postgres `DATE` column is the
  cleaner long-term shape but needs a migration on every table that holds a day.

### 🟢 Export preview rounds hours differently from the file

`formatExportHours` in `apps/web/app/(app)/timesheets/timesheetFormat.ts` uses
`toFixed(1)`: 7h45 reads "7.8" in the preview and 7.75 in the xlsx. Same for the
total.

### 🟢 "Nu au pontat" edge cases (`timesheet-not-logged.util.ts`)

- A person whose user account was deleted, but who is still a person, counts as
  "no account" and is listed as missing every day; a deactivated account is left
  out. Decide which of the two a leaver should be.
- A person added mid-month is listed as missing the days before they existed —
  `persons.createdAt` is not looked at.

### 🟢 Deleting a person hides their hours but not their pieces

`visibleTimesheetWhere` and the summary queries drop timesheets of a deleted
person, so project totals and exports shrink when someone who left is deleted.
The assembly progress queries do not make that join, so the pieces stay. Confirm
which is intended; if hours should stay, people who leave should be deactivated,
not deleted.

### 🟢 One invalid list filter drops all of them

`parseListFilters` in `timesheet.controller.ts` falls back to `{}` when any one
of personId / projectId / activityId / createdAt fails to parse, so a malformed
`personId` on the export returns everyone's entries. Answer 400 instead.

### 🟢 Smaller ones

- Logging time for any day dismisses the "n-ai pontat azi" reminder
  (`dismissTimesheetRemindersForPerson` ignores the work date).
- `GET /timesheets/grouped` with no period aggregates and sorts the whole
  history in memory on every page request.
- `durationMinutes` has no upper bound; "7,5h" and "1.5h" are rejected by
  `parseDurationMinutesInput`, and "0.001" returns 0 instead of null.
- `TimesheetListTab` can stay on "loading" if a reload starts while a load is in
  flight (`reloadLoadedPages` bumps the generation and skips the other's
  `finally`).
- The calendar filters a linked person by name text, not by id, so namesakes
  match (`TimesheetListTab.tsx`, where it passes the search to the calendar).

## Section 3 — Overtime and leave (reviewed 4 Oct 2026)

Already fixed in that pass: typed reserves lost on reload and then approved as
0, an approval settling a different month than the table showed, gap filling
exporting on a stale approval, the over-balance warning counting the request
twice (and for the wrong year), impossible dates answering 500 on leave and on
resolve-days, the month closing before its document was built, the RECUPERARE
warning naming the wrong balance, and the "De plată la aprobare" tile losing
its sign.

### 🟡 The leave balance shown ignores the request's year

`LeaveReviewPanel.tsx` and `LeaveFormPanel.tsx` always fetch the current year's
balance (`GET /leave-requests/balance/:personId` has no `year`), then add or
subtract the request's `dayCount` whatever year it falls in. A request for
January seen in October reads "depășește soldul" against this year's days. The
API's warning now uses the request's year; the panels do not yet.

- Fix: a `year` parameter on the balance endpoint, fetched for
  `leaveRequestYear(startDate)`.
- Decide: a request spanning two years is counted whole in the year it starts
  (`leaveRequestYear`, a documented simplification). Keep or split.

### 🟡 A rejected request can be approved on top of another approved one

`LeaveService.review` does not run `assertNoOverlappingLeave`, and rejected
requests do not count as overlapping. Reject A, file and approve B for the same
days, then approve A: two approved leaves on the same days. ODIHNA days are
charged twice, and in overtime the day is credited twice (`leaveMinutesByDay`
adds). Not checked whether the UI offers approving a rejected request; the API
allows it.

- Decide: refuse, or approve and flag (the house rule is flag, not block).

### 🟡 Re-settling an older month does not reach months approved after it

`carriedInFor` reads the latest approval live and takes older ones as approved.
Re-settle August with a different reserve after September was approved, and
September's stored `carriedInMinutes` no longer matches August's
`carriedOutMinutes`: the difference is lost or counted twice. Same when August
is reapproved after September already took its change on. "Older approved
months stay frozen" is a decision; the reserve change is the part the UI still
allows.

- Decide: lock the reserve of a month that has a later approval, or walk the
  chain forward.

### 🟢 Smaller ones

- "Rămase acum" on an already approved ODIHNA adds the request's own days back
  (`LeaveReviewPanel.tsx`), and the panel shows no overtime balance before a
  RECUPERARE approval.
- Pending badges go stale: overtime after a manual correction or a reviewed
  RECUPERARE; leave when a request is filed from mobile.
- Timesheets on a deleted project still count for overtime and the accounting
  document (`loadOvertimeSource` uses `notDeleted()` only), but are hidden from
  the Pontaje list and its export.
- `resolveAccountingDays` writes day by day outside a transaction, and an
  unknown `personId` answers 500. Its `uuidSchema` also lacks the `p…` seed-id
  form every other schema accepts, so in dev a month with seed people cannot be
  exported.
- `countPendingApprovals` (the sidebar badge) groups the whole timesheet history
  on every read; `computeAllBalances` already bounds its scan with `scanFrom`.
- The accounting preview's "Zile" is `worked + leave + unpaid` and counts CO/CM
  only; the xlsx column is the month norm and also counts CP, DS and INV. "N
  gata pentru export" counts external collaborators; the total does not.
- `LeaveAllocationPanel` uses `parseInt`: "12.7" becomes 12.
- Dates a day early for actions between 00:00 and 03:00: "Revizuit" in the leave
  list and the request date on the docx (both slice a UTC timestamp).
- A past month viewed in the balances tab applies only the latest correction,
  so a month with an earlier one reads wrong once a later one exists.
- The leave list and leave calendar have no guard against an older response
  landing last; leave list filters fall back to none when one is invalid.

## Section 4 — Projects, assemblies, panou (reviewed 18 Dec 2026)

Already fixed in that pass: a typed count in "Loghează execuția" replacing
the pieces already ticked by hand instead of adding to them, every save in the
assembly editor rounding weights per piece to two decimals, a cleared start or
due date that never saved, a form opened from a pinned card erasing the notes
when the full project failed to load, the panou views and the projects list
showing an older response, two quick drags on the pinned cards reaching the
server in the wrong order or snapping back, a project reopened from the
completed table missing from the in-progress one, a new pin landing mid-column
after an unpin, the mobile project order drifting from the panou after an
unpin, activity shares that could fall outside their band, and the leak
warning past ten phones on the availability stream.

### 🟡 A deleted mark keeps its name

The unique index on `(projectId, name)` covers soft-deleted assemblies. Renaming
a line onto the name of a deleted one answers 409 "există deja un ansamblu cu
acest nume", for a mark nobody can see. `AssemblyListScreen.handleSave` runs
the deletions first so that "a mark can be dropped … or freed up for a rename,
in one save" — that does not work: drop A1 and rename A2 to A1 in one save, and
the rename fails.

- Decide: which line is "A1" afterwards? The deleted one holds the timesheets
  and is what a re-import or "add" revives by name (`create`, `importForProject`).
  Options: rename the deleted row out of the way on such a rename (its history
  stays, but a later import no longer revives it), or refuse with a message that
  says the name belongs to a deleted mark.

### 🟡 A deleted project keeps its code

`projects.code` is unique across deleted projects too. Recreating a project
with the code of a deleted one answers 409 "A project with this code already
exists", for a project that is not in any list.

- Decide: free the code on delete (e.g. suffix it), revive the deleted project,
  or keep refusing with a message that names the deleted one.

### 🟢 Smaller ones

- Assembly progress still counts timesheets of a deleted person
  (`loadAssemblyProgress`, `loadProjectProgress`, the gap in
  `setManualProgress`), while the calibration minutes leave them out. Same
  decision as "Deleting a person hides their hours but not their pieces" in
  section 2.
- Row numbers in workbook import issues are off when the sheet has empty rows:
  `sheetToRows` skips them (`includeEmpty: false`), so "rândul N" no longer
  matches Excel. Keeping the row numbers moves the header search too, which only
  looks at the first ten rows.
- `setManualProgress` accepts an activity the project has switched off; the
  ticks are stored but count nowhere.
- `reorderPinnedProjects` does not need the full pinned set, so a stale panou
  leaves a project pinned meanwhile on its old index; one unpinned meanwhile
  fails the whole reorder with 400.
- The assembly count, weight and progress in a table row stay stale after the
  list is edited from that row (`ProjectAssemblyCountCell` passes no
  `onChanged`; `ProjectBreakdownRow` only reloads the breakdown).
- On a July-register paste, an "Obs." note shaped like a project code is taken
  as the code (`parseExcelProjectPaste.ts`, column 16), with no "no Cod
  proiect" warning.
- A new project with a pending list sends the hidden typed weight, not the list
  weight it shows; harmless unless the list import after it fails.
- Anything typed in the project form while the full project is still loading
  is overwritten when it arrives (saving is blocked meanwhile, typing is not).

## Section 5 — Reports (reviewed 18 Dec 2026)

Already fixed in that pass: the productivity tab, the norms and the fișa
showing an older response (a fișa could land under the next project), the
project search on the productivity cards seeing only the API's top 15, the
client bars dropping the rest of the clients so they never added up, a cached
answer naming the wrong period in the heading, and "Eficiență" on the fișa of
a project still in production.

### 🟡 "Proiecte active" stands on the estimate

`reports-active.util.ts`: `hoursPct = worked / estimated`, and `gapPct =
hoursPct − physicalPct` drives the red chip and the whole order of the tab
(largest gap first). The report was written on 10 Sep; the rule that the
estimate is only for the final comparison came on 24 Sep. A project estimated
at 400 h with 300 h logged and 40 % built goes to the top in red; if the real
cost is 800 h it is on track.

- Decide: keep it as the one place the estimate is used mid-project, or give
  the hours side a real base — the norms (h/t × tonnes done per step, from
  delivered projects) or the calibrated progress.

### 🟢 Smaller ones

- The norms count every delivered project with hours, including those pontaged
  only for accounting (under 5 h/t), which the progress calibration leaves out
  as outliers; they pull the pooled and median norms down.
- Norms and calibration take a list's weight as the project's tonnage even
  when some lines have no weight per piece, so missing weights inflate h/t.
- "Pentru X t" in the norms does not add up to the Total row: each activity is
  divided by the tonnage of the projects that had it, the total by all of it.
  Deliberate, so the column wants a label or a note, not new maths.
- Step progress in the reports and the pontaj summary
  (`buildProjectSummaryAssemblyDoneQuery`) does not cap a line at its
  quantity, unlike project progress, so one over-reported line can make up for
  pieces missing on others.
- On time vs late and the month a project falls in are read from
  `completedAt` in server-local days: in production (UTC) a project finished
  between 00:00 and 02:00/03:00 Romanian time counts for the day before. Part
  of the timezone change below.
- "Ore pe activitate" says "Top 9" when the API adds "Alte activități";
  `formatTons` shows "—" for 0 kg and "0,0 t" under 50 kg; an estimate of 0 h
  reads "X din 0h" next to an empty bar.
- Weekend hours: the reports count project hours, not pay, so they stay
  together; nothing to split as overtime does.

## Section 6 — Mobile app and impersonation (reviewed 18 Dec 2026)

Already fixed in that pass:
- A shared phone kept getting the previous account's pushes after a logout. Logout now unregisters the device.
- A logout that failed offline did nothing on screen.
- A failed "Încarcă mai multe" in Concediile mele hid the requests already shown.
- Activities never refreshed in a long-open app.
- An older lookup response could land after a newer one, on both sides.
- In impersonation:
  - Deleting a pontaj and cancelling a request skipped the "acting as" confirm.
  - Escape or a backdrop click during that confirm closed the whole view and lost the form.
  - The confirm said yes when no dialog was registered.
- The leave list answered an unreadable filter with everyone's requests (now 400, as the timesheet list does).
- Fixed afterwards, the same day:
  - The poll preview now plays an answer back the way the server stores it: the same kept days, the same runs, the same refusal of a day already on leave. It shows a person's answers to a saved poll as theirs.
  - Mobile login tells a server error apart from a wrong password, and a deactivated employee apart from an admin account. The server still answers an inactive account like a wrong password, on purpose (tested in section 1).
  - The impersonation skill no longer claims that pieces are editable in `TimesheetEdit`, and it names the module-level state rule.
- The poll detail now opens each requested range in the leave review panel. The user asked for this; it is not a review finding.

Decided on 18 Dec 2026: impersonation keeps the admin's rules on the server
(cancelling a request approved meanwhile, a pontaj on a project the employee no
longer sees). The admin may; it is not to be changed to the employee's rules.

Not ported on purpose: the mobile page-1 dedupe is a module-level promise. In
impersonation it could hand one person's pontaje to the next person opened, so
the twin keeps only the newest-response guard.

### 🟡 Who filed it is lost for leave and for edits

Timesheet creates record the admin in `userId`. `LeaveRequest` has no creator
column, so leave filed through impersonation looks filed by the employee.
Timesheet and leave edits record no editor at all.

- Fix: `createdByUserId` (and maybe `updatedByUserId`) on `LeaveRequest`, set from the current user.
- Needs: a migration.

### 🟡 No polls or notifications in impersonation

Mobile wraps the flow in `PollGate`, `PollsProvider` and `NotificationsProvider`,
and shows `PollBanner` and `NotificationBanner`. The impersonation copy has none
of them and no CSS for them. The admin sees a home screen without the blocking
poll, the banner or the reminders the employee sees.

- Decide: show them read-only, or let the admin answer as the employee. Answering is a write, so it needs a gated wrapper in `impersonationApi.ts`.

### 🟡 A leave calendar poll cannot be answered with "no days"

The submit button needs a change (`hasChanges`). Someone who wants no days off
can't send an empty pick. The poll stays "Nu ai răspuns" with "Deschide
calendarul", is counted as not answered for the admin, and its notification is
never dismissed by a vote. Since bd1eea5 the notification is at least hidden
on the home screen while the banner shows.

- Decide: a "Nu vreau zile libere" answer stored as answered with no days, or accept that silence means no.

### 🟢 Smaller ones

- A pontaj saved on a weak signal whose answer is lost shows an error. A second tap then saves it twice. A fast double tap does not: the button is disabled before the second tap lands. Same root as the missing idempotency key.
- The mobile over-balance warning compares one request with the approved-only balance. Several pending requests that together exceed it are not flagged. It is also always this year's balance, the same as "The leave balance shown ignores the request's year" in section 3.
- A session ended by a 401 (deactivated, expired) cannot unregister its push device. Dropping subscriptions on deactivation belongs with push pruning in section 7.
- "Încarcă mai multe" on Pontajele mele pages by offset. Entries added in between shift a row onto the next page twice.
- The impersonation theme is the admin's stored choice. `.option-row-title-line .finisaj-badge` in `impersonation.css` matches nothing, since the web `FinisajBadge` has no such class.

## Section 7 — Everything else (reviewed 18 Dec 2026)

Already fixed in that pass:
- Emptied fields that never saved on edit:
  - a company's tax code and e-mail;
  - a person's e-mail and "Fără funcție";
  - an activity's "fără culoare".
- A person whose role was deleted could no longer be saved.
- A deleted activity created again kept its old assembly-step setting.
- An external collaborator was stopped in the app by a poll that was never sent to them and doesn't count them.
- Escape inside a picker (person, role, any dropdown) closed the whole panel and lost the form.
- Enter on a closed picker submitted the form, and typing then Enter picked the wrong option or none.
- Older responses could land last on the Companii, Persoane and Utilizatori lists and on the Claude sessions pager.
- The Persoane search saw only the first 200 people, and "stefan" did not find "Ștefan".
- A poll with over 500 characters of details refused to save without saying why.
- A new user whose norm failed to save could not be saved again ("e-mail already used").
- The e-mail errors were in raw English.
- The dev seed had no guard against the production database. It now uses the same block list as the perf seed, moved to `packages/db/prisma/seed-guard.ts`.

### 🟡 A deleted account keeps its e-mail and its person

`users.email` and `users.personId` are plain unique indexes, and deleting a user
is a soft delete. A person whose account was deleted shows as free in the
"Persoană" picker, but a new account for them, or for the same e-mail, answers
"Această persoană are deja un cont" / "Există deja un utilizator cu acest
e-mail". Same family as the deleted marks and project codes in section 4.

- Decide: revive the deleted account on create, free the e-mail and the person on delete, or partial unique indexes (`WHERE "deletedAt" IS NULL`, needs a migration).

### 🟡 Deleting a person leaves their account working

`PersonService.softDelete` touches the person only. An account linked to it
still signs in and logs time against a person no longer listed under Persoane.
The person form gives no warning.

- Decide: deactivate the account with the person, or flag it on delete (the house rule is flag, not block). This ties in with "Deleting a person hides their hours but not their pieces" in section 2.

### 🟡 Renaming a role or activity onto a deleted name

Revive-on-create works. A rename onto the name of a deleted role or activity
answers "Există deja…" for a row nobody can see. Same decision as above and in
section 4.

### 🟢 Smaller ones

- `SlideOverPanel` restores the body scroll on close. Two stacked panels that unmount together (poll detail plus the leave review on top, if the poll list drops the poll meanwhile) can leave the page at `overflow: hidden`. Every panel also uses the same `id="slide-over-title"`.
- `UserFormPanel`: relinking an account to another person keeps showing the old person's norm and auto-presence, and compares against them.
- The person form puts Prenume before Nume. An inactive role shows as "Fără funcție" but is kept on save.
- The company paste:
  - several rows silently use only the first;
  - pasting into an edit form blanks every field the row leaves empty.
- `DateField`: Enter while the typed date is incomplete submits the last valid value, not what is shown. Typing slashes ("1/3/2026") gets mangled.
- "Persoane fără cont" also lists people whose account is deactivated. This matches the API's `account=none` comment; confirm it is wanted.
- `getUserInitials` in `UserFormPanel.tsx` is unused and puts the first name first.
- The company import:
  - numbers rows by parsed row, not by sheet row;
  - "create" allows two companies with the same name, which a later import then rejects as ambiguous.
- A push subscription stays registered after its account is deactivated or deleted. Nothing is sent to it, since notifications go to active accounts only, but pruning it on deactivation would be cleaner.
- `packages/db/prisma/seed-perf.ts` does not typecheck (`role: string` into `createMany`, line 121). It predates the review.

## Tests that fail for reasons of their own (seen 4 Oct 2026)

Found on a full `test:e2e` run; none of them is in code touched by the review.

- `panou-dashboard.e2e-spec.ts` › onLeaveCount: files a leave request for
  "today" and gets 400 on a weekend, because a request needs a working day.
  Passes or fails by the day of the week.
- `project-list-filter.e2e-spec.ts` › statusGroup: expects 2 projects in
  progress and gets 3. Looks like a fixture or the status reduction of 24 Sep
  that the test was not updated for.
- `authorization.e2e-spec.ts` passed in full on 18 Dec 2026, so its old
  `/projects/available` fields failure is gone.

## What is left after the sections

All seven sections were reviewed: 1 to 3 on 4 Oct 2026, 4 to 7 on 18 Dec 2026.
Method: the API side was read in full and the web side by a second reader,
whose findings were re-checked in code. What was local got fixed; what needs a
decision has an entry above.

### Cross-cutting, after the sections

- The timezone change described under section 2 (work dates as UTC midnight,
  "today" in `Europe/Bucharest`). It touches timesheets, leave and overtime, so
  Sections 4 and 5 add only the `completedAt` day in the reports (see section
  5); project dates are shown with local getters, which read UTC midnight as
  the right day in Romania. Section 7 adds the poll deadline: `closesOn` is
  stored as the server's end of day, so in production a poll stays open until
  02:00/03:00 Romanian time the day after.
