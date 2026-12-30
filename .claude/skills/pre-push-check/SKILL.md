---
name: pre-push-check
description: What must be right before FabXpert code is committed or pushed — the admin impersonation view in step with the mobile app, the user guide Claude answers from (apps/api/src/assets/guide) in step with the app, plus what Claude may see over MCP, no pay amounts, web and API deploying apart, database migrations, tests and secrets. Read before every commit or push to master, and when finishing a change that adds, renames, moves or removes anything an admin or a worker can see or do, or changes a business rule or a limit.
---

# Before a commit or a push

Everything here can reach production wrong without breaking a build. Go through the steps,
fix what lags in the same push, then report.

## 1. Run the check

```bash
python3 -I .claude/skills/pre-push-check/check.py
```

It compares everything not yet on `origin/master`, uncommitted work included, and lists
mobile files whose impersonation twin did not change, user-facing files with the guide
chapters that may describe them, names quoted in the guide that no screen shows, new
migrations with the statements that touch existing data, schema changes, and added lines
that look like pay or like a secret.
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

## 4. New data and what Claude may see

A new Prisma field or model reaches Claude only through `apps/api/src/mcp/mcp-catalog.ts`.
Decide for each one: add it with a Romanian description, or leave it out and say so. Never
add credentials, employees' phones or e-mails, client contact persons, or medical leave;
anything else about a person's health, identity or pay is Maria's call. When a field changes
meaning, update its description there.

## 5. No pay in the app

The app counts hours by category; money is worked out elsewhere. No amounts, rates or pay
percentages in screens, exports, the guide or messages, and nothing at all about pay in the
mobile app or its impersonation twin. Progress percentages are fine.

## 6. Web, mobile and API deploy apart

A push deploys them separately, so for some minutes a new screen talks to the old API, and
an installed phone app may stay on the old version for longer. For every changed response or
request:
- a new response field is read with a fallback (`report.projects ?? []`);
- a field or route still used by the previous version is not removed or renamed in one push;
- a new request field is optional on the API.

## 7. Migrations

Committed migrations run on the production database at deploy, right after the push. Read
the SQL of each new one. If it drops, renames, rewrites or deletes existing data, or adds a
required column without a default, stop and ask Maria before pushing, saying what is lost and
whether it can be undone. A migration already on `origin/master` is never edited.

## 8. Tests and secrets

- Typecheck the workspaces touched, run the `packages/shared` tests when it changed, and the
  API e2e specs of the changed area. Stop the API dev server before e2e and start it again
  after. Text-only changes to the guide need no e2e run.
- No `.env` files, keys, passwords, connection strings or personal e-mails in the commit.
  Seed and fixture logins stay where they already are. If a secret was already pushed, tell
  Maria at once: it has to be replaced, not just deleted.

## 9. Report

Tell Maria in a few lines what was updated in impersonation and in the guide, or that
nothing needed it and why, plus anything from steps 4 to 8 she should know. Say which tests
ran and which did not. This check never commits or pushes by itself: that still needs her
request.
