#!/usr/bin/env python3
"""WORKLOG.md 자동 누적 — .github/workflows/worklog.yml 과 같은 로직의 로컬판.

쓰임:
  python3 .github/scripts/worklog.py                 # 지금 HEAD 커밋을 맨 위에 더한다(이미 있으면 건너뜀)
  python3 .github/scripts/worklog.py --rev <해시>    # 특정 커밋을 더한다(예전 커밋 메꾸기)
  python3 .github/scripts/worklog.py --init 10       # 최근 10건으로 새로 만든다(처음 한 번)
"""
import os
import re
import subprocess
import sys

KEEP = 60
MAX_FILES = 8
MARKER = '<!-- WORKLOG_LATEST -->'

HEADER = """# WORKLOG · chaneww.github.io 커밋 로그

`main` 에 푸시될 때마다 GitHub Actions(`.github/workflows/worklog.yml`)가 방금 커밋을 이 아래에 한 건씩 더합니다.
클로드·피클은 작업을 시작하기 전에 이 파일의 최근 내역을 보고 무엇이 바뀌었는지 확인합니다.
(최신 60건 유지 · 최신이 위 · 시각은 KST)

<!-- WORKLOG_LATEST -->
"""


def git(*args):
    return subprocess.run(['git', *args], capture_output=True, text=True, check=True).stdout


def entry_for(rev):
    full = git('rev-parse', rev).strip()
    short = full[:7]
    when = git('log', '-1', '--date=format:%Y-%m-%d %H:%M', '--pretty=%ad', rev).strip()
    subject = git('log', '-1', '--pretty=%s', rev).strip()
    author = git('log', '-1', '--pretty=%an', rev).strip()
    files = [f for f in git('show', '--pretty=format:', '--name-only', rev).splitlines() if f.strip()]
    lines = [f'### {when} · {short} · {author}', subject]
    for f in files[:MAX_FILES]:
        lines.append(f'- `{f}`')
    if len(files) > MAX_FILES:
        lines.append(f'- … 외 {len(files) - MAX_FILES}개 파일')
    return short, '\n'.join(lines) + '\n'


def split_entries(text):
    head, sep, rest = text.partition(MARKER)
    if not sep:
        return HEADER.rstrip('\n') + '\n\n', []
    parts = re.split(r'(?m)^### ', rest)
    entries = ['### ' + p.strip('\n') for p in parts[1:] if p.strip()]
    return head + MARKER, entries


def write(path, head, entries):
    body = '\n\n'.join(e.rstrip('\n') for e in entries[:KEEP])
    text = head.rstrip('\n') + '\n\n' + (body + '\n' if body else '')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(text)


def main():
    os.environ['TZ'] = 'Asia/Seoul'
    args = [a for a in sys.argv[1:]]
    path = 'WORKLOG.md'

    if '--path' in args:
        path = args[args.index('--path') + 1]

    if '--init' in args:
        idx = args.index('--init')
        count = int(args[idx + 1]) if len(args) > idx + 1 else 10
        revs = git('log', f'-n{count}', '--pretty=%H').split()
        entries = [entry_for(r)[1] for r in revs]
        head = HEADER.rstrip('\n')
        write(path, head, entries)
        print(f'init {len(entries)} entries -> {path}')
        return

    rev = 'HEAD'
    if '--rev' in args:
        rev = args[args.index('--rev') + 1]

    existing = open(path, encoding='utf-8').read() if os.path.exists(path) else HEADER
    head, entries = split_entries(existing)
    short, entry = entry_for(rev)
    if any(f'· {short} ·' in e.splitlines()[0] for e in entries):
        print(f'already logged {short}')
        return
    write(path, head, [entry] + entries)
    print(f'logged {short} ({len(entries) + 1} entries)')


if __name__ == '__main__':
    main()
