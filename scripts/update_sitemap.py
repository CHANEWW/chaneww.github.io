#!/usr/bin/env python3
"""sitemap.xml 의 <lastmod> 를 각 파일의 마지막 git 커밋 날짜(UTC→KST 날짜)로 갱신한다.
사용: python3 scripts/update_sitemap.py   (저장소 루트에서)"""
import re, subprocess, sys
from urllib.parse import urlparse
BASE = 'https://chaneww.github.io/'
src = open('sitemap.xml', encoding='utf-8').read()

def last_date(path):
    out = subprocess.run(['git', 'log', '-1', '--format=%cs', '--', path],
                         capture_output=True, text=True).stdout.strip()
    return out or None

def sub(m):
    loc = m.group(1)
    path = urlparse(loc).path.lstrip('/') or 'index.html'
    if path.endswith('/'):
        path += 'index.html'
    d = last_date(path)
    return m.group(0) if not d else re.sub(r'<lastmod>[^<]*</lastmod>', '<lastmod>%s</lastmod>' % d, m.group(0))

new = re.sub(r'<url><loc>([^<]*)</loc>.*?</url>', sub, src)
open('sitemap.xml', 'w', encoding='utf-8').write(new)
print('sitemap updated', file=sys.stderr)
