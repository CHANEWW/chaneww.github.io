#!/usr/bin/env python3
"""IndexNow 제출 — 방금 푸시로 바뀐 공개 HTML 경로를 색인 엔진에 알린다.

쓰임 (Actions 안에서):
  python3 .github/scripts/indexnow.py              # 이번 푸시에서 바뀐 공개 HTML
  python3 .github/scripts/indexnow.py --full       # sitemap.xml 의 모든 공개 URL
  python3 .github/scripts/indexnow.py --dry-run    # 보낼 목록만 출력

바뀐 파일은 GITHUB_EVENT_BEFORE..GITHUB_EVENT_AFTER 범위로 git diff 해서 찾는다.
키는 저장소 루트의 32자리 hex `<키>.txt` 파일에서 읽는다(파일 이름 = 키, 내용 = 키).
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

HOST = 'chaneww.github.io'
BASE = 'https://' + HOST
ENDPOINT = 'https://api.indexnow.org/indexnow'

# 색인에 보낼 공개 경로만. (교실도구·문서·업무 도구는 robots.txt 와 같은 기준으로 제외)
ALLOW_DIRS = ('labs/', 'game/')
ALLOW_ROOT = ('index.html', 'index_3d.html')
DENY_PREFIX = ('class/', 'docs/', 'start/', 'desk/', 'drop/', 'dashboard/',
               'picklaude/', 'scripts/', '.github/')
DENY_ROOT = ('work.html', '404.html', 'live_check.html')

CHUNK = 500          # 요청 1회에 담을 URL 수
RETRY_WAITS = (5, 20)  # 429·5xx 일 때 다시 보내기까지의 대기(초)


def git(*args):
    return subprocess.run(['git', *args], capture_output=True, text=True, check=True).stdout


def find_key():
    env = os.environ.get('INDEXNOW_KEY', '').strip()
    if re.fullmatch(r'[0-9a-f]{32}', env):
        return env
    for name in sorted(os.listdir('.')):
        if re.fullmatch(r'[0-9a-f]{32}\.txt', name):
            return name[:-4]
    sys.exit('IndexNow 키 파일(32자리 hex .txt)을 찾지 못했습니다.')


def url_for(path):
    if path == 'index.html':
        return BASE + '/'
    return BASE + '/' + path


def is_public(path):
    if not path.endswith('.html'):
        return False
    if '/' not in path:            # 루트 HTML 은 두 입구만 보낸다(인증 파일·404·work.html 제외)
        return path in ALLOW_ROOT
    if path in DENY_ROOT or path.startswith(DENY_PREFIX):
        return False
    return path.startswith(ALLOW_DIRS)


def changed_files():
    """이번 푸시에서 추가·수정된 파일. 첫 푸시(before=0)면 그 커밋이 건드린 파일 전체."""
    before = os.environ.get('GITHUB_EVENT_BEFORE', '').strip()
    after = os.environ.get('GITHUB_EVENT_AFTER', 'HEAD').strip() or 'HEAD'
    zero = set(before) <= {'0'}
    if not before or zero:
        out = git('diff-tree', '--no-commit-id', '--name-only', '-r', '--root', after)
    else:
        out = git('diff', '--name-only', '--diff-filter=d', before, after)
    return [line.strip() for line in out.splitlines() if line.strip()]


def sitemap_urls():
    with open('sitemap.xml', encoding='utf-8') as fh:
        locs = re.findall(r'<loc>([^<]+)</loc>', fh.read())
    return [loc.strip() for loc in locs if loc.strip().startswith(BASE)]


def post(key, urls):
    """URL 묶음을 차례로 보낸다. 마지막 상태 코드를 돌려준다."""
    last = None
    for index, start in enumerate(range(0, len(urls), CHUNK), 1):
        chunk = urls[start:start + CHUNK]
        payload = json.dumps({
            'host': HOST,
            'key': key,
            'keyLocation': BASE + '/' + key + '.txt',
            'urlList': chunk,
        }).encode('utf-8')
        req = urllib.request.Request(ENDPOINT, data=payload, method='POST', headers={
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': 'chaneww-indexnow/1.0',
        })
        for attempt, wait in enumerate((0,) + RETRY_WAITS, 1):
            if wait:
                print(f'  {wait}초 뒤 다시 시도합니다 ({attempt - 1}회 실패)')
                time.sleep(wait)
            try:
                with urllib.request.urlopen(req, timeout=30) as res:
                    last = res.status
                    print(f'- 묶음 {index}: {len(chunk)}건 → HTTP {last}')
                break
            except urllib.error.HTTPError as err:
                last = err.code
                print(f'- 묶음 {index}: {len(chunk)}건 → HTTP {last} {err.reason}')
                if 400 <= err.code < 500 and err.code != 429:
                    return last
            except urllib.error.URLError as err:
                last = 'error'
                print(f'- 묶음 {index}: 연결 실패 — {err.reason}')
    return last


def main():
    args = sys.argv[1:]
    dry = '--dry-run' in args
    key = find_key()

    if '--full' in args:
        urls = sitemap_urls()
        print(f'sitemap.xml 공개 URL {len(urls)}건')
    else:
        paths = sorted({p for p in changed_files() if is_public(p)})
        paths = [p for p in paths if os.path.exists(p)]
        urls = [url_for(p) for p in paths]
        print(f'이번 푸시에서 바뀐 공개 HTML {len(urls)}건')

    for url in urls:
        print('  ' + url)

    if not urls:
        print('보낼 URL 이 없습니다.')
        return 0
    if dry:
        return 0

    status = post(key, urls)
    if status in (200, 202):
        print(f'IndexNow 제출 완료 (HTTP {status})')
        return 0
    if status == 429:
        print('::warning::IndexNow 가 요청 한도(429)로 거절했습니다. 다음 푸시에서 다시 알립니다.')
        return 0
    print(f'::error::IndexNow 제출 실패 (HTTP {status})')
    return 1


if __name__ == '__main__':
    sys.exit(main())
