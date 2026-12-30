---
name: pre-push-check
description: What must be in step before FabXpert code is committed or pushed — the admin impersonation view with the mobile app, and the user guide Claude answers from (apps/api/src/assets/guide) with what the app does. Read before every commit or push to master, and when finishing a change that adds, renames, moves or removes anything an admin or a worker can see or do, or changes a business rule or a limit.
---

# Before a commit or a push

Two copies go stale without breaking any build: the impersonation view and the user guide.
Check both, fix what lags in the same push, then report.

## 1. Run the check

```bash
python3 -I .claude/skills/pre-push-check/check.py
```

It compares everything not yet on `origin/master`, uncommitted work included, and lists
mobile files whose impersonation twin did not change, user-facing files with the guide
chapters that may describe them, and names quoted in the guide that no screen shows.
It only points at places to read: a listed line is not always a mistake, and a clean run
does not prove the guide is right. Pass a base to check another range: `check.py <ref>`.

## 2. Impersonation

For each mobile file listed, follow the `impersonation-mirror` skill: port the change, or
make sure the difference is one that skill allows.

## 3. User guide

`apps/api/src/assets/guide/*.md` is the only source clients get their answers from, through
the MCP tool `ghid`. Read the diff and ask: would an admin following today's guide now do
the wrong thing, or miss something new?

Update it for:
- a new, renamed, moved or removed page, tab, button, field or tick;
- a changed rule: who sees what, what counts where, what blocks, from which month;
- a limit that is gone or new, a new module, export or import: `16-arhitectura.md`;
- the steps on the phone: `11-aplicatia-de-telefon.md`.

Leave it alone for refactoring, styling, performance, tests, and fixes that restore what the
guide already says.

How to write it:
- In Romanian. One question per `##` heading, worded the way a client would ask it.
- Short: what they want, what they tick or press, then `📍` and the menu path.
- Names exactly as on screen, in „…”. Check the claim in the code, never from memory.
- Correct the existing answer instead of adding a second one, and search the other chapters
  for the same fact: a rule is often mentioned in several.
- No client data, credentials, or pay amounts, rates or percentages.
- A new chapter is a new numbered file; the tool picks it up by itself.

## 4. Report

Tell Maria in a line or two what was updated in impersonation and in the guide, or that
nothing needed it and why. This check never commits or pushes by itself: that still needs
her request.
