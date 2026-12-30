"""Points at what to read before a push: stale copies, migrations, pay wording and secrets."""

import os
import pathlib
import re
import subprocess
import sys

BASE = sys.argv[1] if len(sys.argv) > 1 else 'origin/master'
WEB = 'apps/web/app/(app)/'
MOBILE = 'apps/mobile/src/'
TWIN = WEB + 'admin/impersonation/'
GUIDE = 'apps/api/src/assets/guide/'

# Mobile folders that have no twin on purpose (see the impersonation-mirror skill).
NO_TWIN = ('polls/', 'notifications/')

# Path fragment -> guide chapters that describe it.
CHAPTERS = [
    (MOBILE, ['11']),
    (WEB + 'panou/', ['02']),
    (WEB + 'projects/', ['03', '04']),
    (WEB + 'timesheets/', ['05', '06', '07']),
    (WEB + 'concedii/', ['08']),
    (WEB + 'people/', ['09']),
    (WEB + 'companies/', ['09']),
    (WEB + 'admin/', ['09', '10', '14', '15']),
    (WEB + 'reports/', ['12']),
    (WEB + 'tasks/', ['13']),
    (WEB, ['01']),
    ('apps/api/src/project/', ['03']),
    ('apps/api/src/assembly/', ['04']),
    ('apps/api/src/timesheet/', ['05', '11']),
    ('apps/api/src/overtime/', ['06', '07']),
    ('apps/api/src/leave/', ['08']),
    ('apps/api/src/person/', ['09']),
    ('apps/api/src/user/', ['09']),
    ('apps/api/src/company/', ['09']),
    ('apps/api/src/activity/', ['10']),
    ('apps/api/src/hours-category/', ['10', '06']),
    ('apps/api/src/reports/', ['12']),
    ('apps/api/src/task/', ['13']),
    ('apps/api/src/poll/', ['14']),
    ('apps/api/src/mcp/', ['15', '16']),
    ('packages/shared/src/', ['16']),
    ('packages/db/prisma/schema.prisma', ['16']),
]

# Quoted in the guide on purpose without being on a screen: phone menus and client data.
NOT_LABELS = {
    'Adaugă pe ecranul de pornire',
    'Instalează aplicația',
    'Nume Prenume',
    'Tranzit pasager',
}

# Chapters that quote what people say to Claude, not names of buttons.
SPEECH_CHAPTERS = ('15', '17')

MIGRATIONS = 'packages/db/prisma/migrations/'
SCHEMA = 'packages/db/prisma/schema.prisma'

# Statements that change or remove what is already stored.
RISKY_SQL = re.compile(
    r'\b(DROP|TRUNCATE|DELETE\s+FROM|(?<!ON )UPDATE|RENAME|SET\s+NOT\s+NULL|ALTER\s+COLUMN)\b'
    r'|ADD\s+COLUMN(?![^,;]*\bDEFAULT\b)[^,;]*\bNOT\s+NULL\b',
    re.I,
)

PAY = re.compile(r'\b(lei|RON|EUR|euro|tarif\w*|salari\w*|spor|sporul\w*|sporuri\w*)\b', re.I)
PAY_FOLDERS = ('apps/web/', MOBILE, GUIDE, 'packages/shared/src/')

SECRET = re.compile(
    r'-----BEGIN [A-Z ]*PRIVATE KEY'
    r'|\b\w+://[^\s:/@\'"]+:[^\s@\'"]+@'
    r'|\b(sk-[\w-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_\w{20,})'
    r'|(password|secret|api_?key|token)\w*[\'"]?\s*[:=]\s*[\'"][^\'"\s]{8,}[\'"]',
    re.I,
)


def git(*args):
    result = subprocess.run(['git', *args], capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit(f'git {" ".join(args)} failed: {result.stderr.strip()}')
    return [line for line in result.stdout.split('\0') if line]


def added_lines(path, untracked):
    """The new lines of a file as (line number, text); a new file counts whole."""
    file = pathlib.Path(path)
    if not file.is_file():
        return []
    if path in untracked:
        text = file.read_text(encoding='utf8', errors='replace')
        return list(enumerate(text.splitlines(), 1))
    result = subprocess.run(
        ['git', 'diff', '--no-color', '--no-ext-diff', '-U0', BASE, '--', path],
        capture_output=True, text=True, errors='replace', check=True,
    )
    lines, number, in_hunk = [], 0, False
    for line in result.stdout.split('\n'):
        hunk = re.match(r'@@ -\S+ \+(\d+)', line)
        if hunk:
            number, in_hunk = int(hunk.group(1)), True
        elif in_hunk and line.startswith('+'):
            lines.append((number, line[1:]))
            number += 1
    return lines


def show(title, rows):
    print(f'\n{title}')
    print('\n'.join(rows) or '  none')


def twin_of(path):
    inner = path[len(MOBILE):]
    if inner == 'index.css':
        return TWIN + 'impersonation.css'
    if inner.startswith('components/'):
        return TWIN + 'screens/' + inner[len('components/'):]
    if inner.startswith(('utils/', 'context/', 'hooks/', 'types/')):
        return TWIN + inner
    return None


def is_code(path):
    return path.endswith(('.ts', '.tsx', '.css', '.prisma')) and '.test.' not in path


def main():
    root = subprocess.run(
        ['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True, check=True
    ).stdout.strip()
    repo = pathlib.Path(root)
    os.chdir(repo)
    changed = set(git('diff', '--name-only', '--no-renames', '-z', BASE))
    untracked = set(git('ls-files', '--others', '--exclude-standard', '-z'))
    changed |= untracked
    print(f'{len(changed)} files changed since {BASE}\n')

    print('Impersonation: mobile files whose twin did not change')
    behind = []
    for path in sorted(changed):
        if not path.startswith(MOBILE) or not is_code(path):
            continue
        if path[len(MOBILE):].startswith(NO_TWIN):
            continue
        twin = twin_of(path)
        if twin in changed:
            continue
        note = 'twin not changed' if twin and (repo / twin).exists() else 'no twin'
        behind.append(f'  {path} ({note})')
    print('\n'.join(behind) or '  none')

    print('\nGuide: chapters that may describe the change')
    touched = {}
    for path in sorted(changed):
        if not is_code(path) or path.startswith(TWIN):
            continue
        for prefix, chapters in CHAPTERS:
            if path.startswith(prefix):
                for chapter in chapters:
                    touched.setdefault(chapter, []).append(path)
                break
    files = {file.name[:2]: file for file in sorted((repo / GUIDE).glob('[0-9][0-9]-*.md'))}
    for chapter, paths in sorted(touched.items()):
        file = files.get(chapter)
        if file is None:
            print(f'  chapter {chapter} is gone: fix CHAPTERS in check.py')
            continue
        state = 'updated' if GUIDE + file.name in changed else 'NOT updated'
        print(f'  {file.name}: {state}')
        for path in paths:
            print(f'      {path}')
    if not touched:
        print('  none')

    print('\nGuide: quoted names not found on any screen')
    sources = []
    for folder in ('apps/web/app', 'apps/web/components', 'apps/mobile/src', 'packages/shared/src', 'apps/api/src'):
        for file in (repo / folder).rglob('*.ts*'):
            if 'node_modules' not in file.parts and '.next' not in file.parts:
                sources.append(file.read_text(encoding='utf8'))
    text = re.sub(r'\s+', ' ', ' '.join(sources))
    missing = []
    for chapter, file in files.items():
        if chapter in SPEECH_CHAPTERS:
            continue
        # Fenced blocks are prompts and templates, not names of buttons.
        body = re.sub(r'```.*?```', '', file.read_text(encoding='utf8'), flags=re.S)
        names = {name for name in re.findall(r'„([^”\n]+)”', body) if name not in text} - NOT_LABELS
        if names:
            missing.append(f'  {file.name}: ' + '; '.join(sorted(names)))
    print('\n'.join(missing) or '  none')

    migrations, pay, secrets = [], [], []
    for path in sorted(changed):
        name = pathlib.Path(path).name
        if name.startswith('.env') and not name.endswith('.example'):
            secrets.append(f'  {path}: environment file')
        added = added_lines(path, untracked)
        if path.startswith(MIGRATIONS) and path.endswith('.sql'):
            sql = re.sub(r'--[^\n]*', '', '\n'.join(line for _, line in added))
            risky = [' '.join(part.split()) for part in sql.split(';') if RISKY_SQL.search(part)]
            migrations.append(f'  {path}: ' + ('touches existing data' if risky else 'only adds'))
            migrations += [f'      {statement[:160]}' for statement in risky]
        if path.startswith(PAY_FOLDERS):
            pay += [f'  {path}:{n}: {line.strip()[:120]}' for n, line in added if PAY.search(line)]
        # The place only, so a real secret is never printed.
        secrets += [f'  {path}:{n}' for n, line in added if SECRET.search(line)]
    show('Migrations: they run in production right after the push', migrations)
    show(
        'Schema: new or changed lines to weigh against mcp-catalog.ts',
        [
            f'  {n}: {line.strip()}'
            for n, line in (added_lines(SCHEMA, untracked) if SCHEMA in changed else [])
            if line.strip() and not line.strip().startswith('//')
        ],
    )
    show('Pay: added lines that may talk about money', pay)
    show('Secrets: added lines that look like one', secrets)


main()
