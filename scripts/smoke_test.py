#!/usr/bin/env python3
"""가상실험실 스모크 테스트 — AI 토큰 없이 로컬·GitHub Actions 러너에서 돈다.

    python3 scripts/smoke_test.py                  # 전체 (정적 + 브라우저)
    python3 scripts/smoke_test.py --static-only     # 브라우저 없이 정적 검사만
    python3 scripts/smoke_test.py --only physics    # 경로에 'physics' 가 든 페이지만
    python3 scripts/smoke_test.py --workers 6       # 병렬 브라우저 수 (기본 4)

검사 항목
  1. 정적
     - data/labs.json ↔ 5곳(index.html·index_3d.html·class/worksheet_archive.html·README.md·
       sitemap.xml) 동기화 (`sync_labs.py --check`)
     - 공개 파일에 API 키·PIN 평문 없음
     - 금지 폰트(SeoulNamsanL/B/EB) 없음
     - 내부 링크·이미지·스크립트 파일이 실제로 있는지
     - labs/common/i18n.js 사전이 정상이고 핵심 번역 키가 있는지
  2. 브라우저(Playwright Chromium, 모바일 390×844)
     - 페이지 오류(pageerror)·콘솔 오류 0
     - 로컬 자산 4xx/5xx 0
     - 가로 넘침(scrollWidth > clientWidth) 0
     - i18n 사전 로드 여부

종료코드 0 = 통과, 1 = 실패.
"""
import argparse
import concurrent.futures
import glob
import http.server
import json
import os
import re
import socketserver
import subprocess
import sys
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOBILE = {'width': 390, 'height': 844}

# 브라우저로 열지 않는 파일 — 이유를 적어 둔다.
SKIP_PAGES = {
    '404.html': '리다이렉트 전용',
    'labs/template.html': '새 실험용 빈 템플릿(자리표시자)',
    'work.html': '교사 PIN 게이트',
    'drop/index.html': 'PIN 게이트 개인 보관함',
    'desk/index.html': '피클로드(PIN 게이트)',
    'start/index.html': 'PIN 게이트',
    'dashboard/index.html': 'PIN 게이트',
    'picklaude/index.html': 'PIN 게이트',
    'googlecd7963d16e2a5f18.html': '검색엔진 소유확인 페이지',
    'naverf9cd7184acbc6eca540c2fe46b913049.html': '검색엔진 소유확인 페이지',
}

# 외부 도메인(런너에서 막혀도 실패로 보지 않는다)
EXTERNAL_OK = re.compile(
    r'(workers\.dev|jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|open-meteo\.com|'
    r'cdn\.tailwindcss\.com|unpkg\.com|cdnjs\.cloudflare\.com|storage\.googleapis\.com|'
    r'sheets\.googleapis\.com|script\.google\.com|www\.googletagmanager\.com|google-analytics\.com)')

# 이 문자열이 섞인 콘솔 오류는 로컬 결함이 아니다(외부 요청 실패 안내)
CONSOLE_NOISE = re.compile(
    r'(Failed to load resource.*(workers\.dev|jsdelivr\.net|open-meteo|googleapis|gstatic|'
    r'googletagmanager|google-analytics|tailwindcss|unpkg|cloudflare\.com)|'
    r'net::ERR_(NAME_NOT_RESOLVED|CONNECTION|INTERNET_DISCONNECTED|BLOCKED|TIMED_OUT|ABORTED|'
    r'ADDRESS_UNREACHABLE|CERT|SSL)|ERR_FAILED.*(workers\.dev|jsdelivr|open-meteo)|'
    r'WebGL|GL_|SwiftShader|THREE\.WebGLRenderer|'
    r'navigator\.vibrate|chromestatus\.com|Autoplay|AudioContext was not allowed|'
    r'Permissions policy violation|Fullscreen request denied)')

SECRET_PATTERNS = [
    ('Google API 키', re.compile(r'AIza[0-9A-Za-z_\-]{35}')),
    ('OpenAI 키', re.compile(r'sk-[A-Za-z0-9]{32,}')),
    ('Gemini/Google 생성키', re.compile(r'AIzaSy[0-9A-Za-z_\-]{30,}')),
    ('Cloudflare/API 토큰', re.compile(r'(?i)(?:token|secret|api[_-]?key|bearer)[\'"]?\s*[:=]\s*[\'"`]([A-Za-z0-9_\-]{32,})[\'"`]')),
    ('네이버 클라이언트 시크릿', re.compile(r'NAVER_(CLIENT_)?SECRET\s*[:=]\s*[\'"][^\'"]{8,}')),
    ('JWT', re.compile(r'eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}')),
]
# 공개되어도 되는 값(비밀이 아님) — Cloudflare Web Analytics 비콘 토큰은 모든 페이지에 박히는 공개 값이다.
PUBLIC_VALUES = {'ff9296d9189b443bad932378cd148f3f'}

PIN_PATTERN = re.compile(r'(?i)(pin|비밀번호|비번)\s*[:=]\s*[\'"`](\d{4,8})[\'"`]')
FORBIDDEN_FONT = re.compile(r'SeoulNamsan(L|B|EB)\b')


def rel(p):
    return os.path.relpath(p, ROOT).replace(os.sep, '/')


def all_html():
    out = []
    for p in sorted(glob.glob(os.path.join(ROOT, '**', '*.html'), recursive=True)):
        r = rel(p)
        if r.startswith('.'):
            continue
        out.append(r)
    return out


# --------------------------------------------------------------- static
def check_sync():
    p = subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'sync_labs.py'), '--check',
                        '--quiet'], cwd=ROOT, capture_output=True, text=True)
    return p.returncode == 0, (p.stdout + p.stderr).strip()


def public_files():
    skip_dirs = {'.git', 'node_modules', '__pycache__'}
    for base, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        for f in files:
            yield rel(os.path.join(base, f))


TEXT_EXT = {'.html', '.js', '.json', '.css', '.md', '.xml', '.txt', '.webmanifest', '.yml'}


def _looks_like_token(value):
    """base64 이미지 조각·구분선 같은 우연한 긴 문자열을 걸러낸다."""
    if len(set(value)) <= 3:
        return False
    if not re.search(r'[0-9]', value) or not re.search(r'[A-Za-z]', value):
        return False
    return True


def check_secrets_real():
    bad = []
    for path in public_files():
        if os.path.splitext(path)[1].lower() not in TEXT_EXT:
            continue
        full = os.path.join(ROOT, path)
        if os.path.getsize(full) > 6 * 1024 * 1024:
            continue
        try:
            text = open(full, encoding='utf-8').read()
        except UnicodeDecodeError:
            continue
        for name, rx in SECRET_PATTERNS:
            for m in rx.finditer(text):
                value = m.group(m.lastindex) if m.lastindex else m.group(0)
                if not _looks_like_token(value) or value in PUBLIC_VALUES:
                    continue
                if EXTERNAL_OK.search(m.group(0)):
                    continue
                bad.append((path, name, value[:6] + '…'))
        for m in PIN_PATTERN.finditer(text):
            val = m.group(2)
            # 실제 PIN 은 Worker Secret 에만 있다. 문서·예시의 자리표시자는 허용
            if val in {'0000', '1234', '12345', '123456', '1111'}:
                continue
            ctx = text[max(0, m.start() - 40):m.start()]
            if re.search(r'(?i)(placeholder|example|예시|자리|input|type=|name=|id=)', ctx):
                continue
            bad.append((path, 'PIN 평문', val[:2] + '**'))
    return bad


def check_fonts():
    bad = []
    for path in public_files():
        if os.path.splitext(path)[1].lower() not in {'.html', '.css'}:
            continue
        text = open(os.path.join(ROOT, path), encoding='utf-8', errors='ignore').read()
        for m in FORBIDDEN_FONT.finditer(text):
            bad.append((path, m.group(0)))
    return bad


def check_catalog_files():
    """data/labs.json 의 href·학습지가 실제 파일을 가리키는지."""
    data = json.load(open(os.path.join(ROOT, 'data', 'labs.json'), encoding='utf-8'))
    bad = []
    for lab in data['labs']:
        href = lab.get('href')
        if href and not os.path.exists(os.path.join(ROOT, href)):
            bad.append((lab.get('key'), href))
    ids = {w.get('id') for w in data.get('worksheets', [])}
    for lab in data['labs']:
        wid = lab.get('worksheet')
        if wid and wid not in ids:
            bad.append((lab.get('key'), '학습지 id %r 없음' % wid))
    for sheet in data.get('worksheets', []):
        p = sheet.get('path')
        if p and not os.path.exists(os.path.join(ROOT, 'labs', p)):
            bad.append((sheet.get('id'), 'labs/' + p))
    return bad


def check_readme_folders():
    """README 저장소 구조 블록의 폴더별 파일 수가 실제와 같은지."""
    text = open(os.path.join(ROOT, 'README.md'), encoding='utf-8').read()
    try:
        block = text[text.index('## 📁 저장소 구조'):text.index('## 🛠 기술 스택')]
    except ValueError:
        return [('-', '저장소 구조 블록을 찾지 못함')]
    bad = []
    for m in re.finditer(r'^\s+([a-z_]+)/\s+.*?(\d+)\s*$', block, re.M):
        folder, stated = m.group(1), int(m.group(2))
        hits = glob.glob(os.path.join(ROOT, 'labs', '*', folder, '*.html'))
        if not hits:
            continue
        if len(hits) != stated:
            bad.append((folder + '/', 'README %d · 실제 %d' % (stated, len(hits))))
    return bad


def check_links():
    bad = []
    link_rx = re.compile(r'(?:href|src)="([^"#?]+)(?:\?[^"]*)?(?:"|#)')
    pages = all_html()
    for page in pages:
        text = open(os.path.join(ROOT, page), encoding='utf-8', errors='ignore').read()
        for target in set(link_rx.findall(text)):
            if not target or target.startswith(('http://', 'https://', 'mailto:', 'tel:', 'data:',
                                               'javascript:', '//', '#', 'about:')):
                continue
            if any(t in target for t in ("' +", '" +', '${', '`', '+ ', "'+", '"+')):
                continue  # JS 로 조립되는 자리표시자
            if target.startswith('/'):
                full = os.path.join(ROOT, target.lstrip('/'))
            else:
                full = os.path.normpath(os.path.join(os.path.dirname(os.path.join(ROOT, page)), target))
            if not os.path.exists(full):
                bad.append((page, target))
    return bad


def load_dict_keys():
    path = os.path.join(ROOT, 'labs', 'common', 'i18n.js')
    src = open(path, encoding='utf-8').read()
    keys = set()
    for m in re.finditer(r'(?:window\.SVL_I18N_DICT\s*=\s*|Object\.assign\(window\.SVL_I18N_DICT,\s*)\{', src):
        start = src.index('{', m.start())
        depth = 0
        for k in range(start, len(src)):
            if src[k] == '{':
                depth += 1
            elif src[k] == '}':
                depth -= 1
                if depth == 0:
                    end = k + 1
                    break
        try:
            keys.update(json.loads(src[start:end]).keys())
        except json.JSONDecodeError as e:
            return None, 'JSON 파싱 실패: %s' % e
    return keys, None


CORE_KEYS = ['메인', '초기화', '시점정렬', '전체화면', '다국어(5개국어)', '제안하기']


def check_i18n_dict():
    keys, err = load_dict_keys()
    if err:
        return False, err
    if len(keys) < 10000:
        return False, 'i18n 사전이 너무 작습니다 (%d개)' % len(keys)
    missing = [k for k in CORE_KEYS if k not in keys]
    if missing:
        return False, '핵심 번역 키 누락: %s' % missing
    return True, '사전 %d개 · 핵심 키 %d/%d' % (len(keys), len(CORE_KEYS) - len(missing), len(CORE_KEYS))


# --------------------------------------------------------------- browser
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass


def start_server():
    os.chdir(ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    # 스레드를 요청마다 만들면 병렬 브라우저에서 스레드 한도에 걸린다 -> 단일 스레드 서버
    httpd = socketserver.TCPServer(('127.0.0.1', 0), Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


UNLOCK_JS = """
try {
  sessionStorage.setItem('svl_work_unlocked', '1');
  sessionStorage.setItem('svl_tt_pin', 'smoke-test');
} catch (e) {}
"""


def scan_pages(pages, port, workers):
    """브라우저 1개 + 컨텍스트 N개로 동시에 훑는다(스레드/프로세스 폭증 없이)."""
    import asyncio
    return asyncio.run(_scan(pages, port, workers))


async def _scan(pages, port, workers):
    import asyncio
    from playwright.async_api import async_playwright

    base = 'http://127.0.0.1:%d/' % port
    results = {}
    queue = asyncio.Queue()
    for p in pages:
        queue.put_nowait(p)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch()

        async def visit(page_path):
            ctx = await browser.new_context(viewport=MOBILE, is_mobile=True, has_touch=True,
                                            device_scale_factor=1)
            errors, local_bad, external_bad = [], [], []
            overflow = i18n = None
            try:
                await ctx.add_init_script(UNLOCK_JS)
                page = await ctx.new_page()
                page.on('pageerror', lambda e: errors.append('pageerror: %s' % str(e)[:300]))
                page.on('console', lambda m: errors.append('console: %s' % m.text[:300])
                        if m.type == 'error' else None)
                page.on('response', lambda r: _on_response(r, base, local_bad, external_bad))
                page.on('requestfailed', lambda r: _on_failed(r, base, local_bad, external_bad))
                try:
                    await page.goto(base + page_path, wait_until='domcontentloaded', timeout=30000)
                    await page.wait_for_timeout(900)
                    overflow = await page.evaluate(
                        '() => { const d = document.documentElement;'
                        ' const w = Math.max(d.scrollWidth, document.body ? document.body.scrollWidth : 0);'
                        ' return {scroll: w, client: d.clientWidth,'
                        ' over: Math.max(0, w - d.clientWidth)}; }')
                    i18n = await page.evaluate(
                        '() => { const d = window.SVL_I18N_DICT;'
                        ' return d ? Object.keys(d).length : null; }')
                except Exception as e:
                    errors.append('load: %s' % str(e)[:300])
            finally:
                try:
                    await ctx.close()
                except Exception:
                    pass
            results[page_path] = {'errors': errors, 'local': local_bad,
                                  'external': external_bad, 'overflow': overflow, 'i18n': i18n}

        done = [0]

        async def worker():
            while True:
                try:
                    page_path = queue.get_nowait()
                except asyncio.QueueEmpty:
                    return
                try:
                    await asyncio.wait_for(visit(page_path), timeout=75)
                except Exception as e:
                    results[page_path] = {'errors': ['visit: %s' % str(e)[:200]], 'local': [],
                                          'external': [], 'overflow': None, 'i18n': None}
                done[0] += 1
                if done[0] % 25 == 0 or done[0] == len(pages):
                    print('   … %d/%d 페이지' % (done[0], len(pages)), flush=True)

        await asyncio.gather(*[worker() for _ in range(workers)])
        await browser.close()
    return results


def _on_response(r, base, local_bad, external_bad):
    try:
        url = r.url
        if not url.startswith(base):
            external_bad.append('%d %s' % (r.status, url.split('?')[0][:100]))
            return
        if r.status >= 400:
            local_bad.append('%d %s' % (r.status, url[len(base) - 1:].split('?')[0]))
    except Exception:
        pass


def _on_failed(r, base, local_bad, external_bad):
    try:
        url = r.url
        if url.startswith(base):
            local_bad.append('FAILED %s' % url[len(base) - 1:].split('?')[0])
        else:
            external_bad.append('FAILED %s' % url.split('?')[0][:100])
    except Exception:
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--only', default=None, help='경로에 이 문자열이 든 페이지만')
    ap.add_argument('--static-only', action='store_true')
    ap.add_argument('--max-report', type=int, default=12, help='실패 항목 출력 개수')
    args = ap.parse_args()

    failures = []
    print('== 정적 검사 ==')
    ok, msg = check_sync()
    print('%-28s %s %s' % ('labs.json 동기화', 'OK' if ok else 'FAIL', '' if ok else msg.split('\n')[0]))
    if not ok:
        failures.append(('sync', msg))

    for name, fn in (('금지 폰트', check_fonts), ('API 키·PIN 평문', check_secrets_real)):
        bad = fn()
        print('%-28s %s (%d건)' % (name, 'OK' if not bad else 'FAIL', len(bad)))
        for b in bad[:args.max_report]:
            print('   ', b)
        if bad:
            failures.append((name, bad))

    bad = check_links()
    print('%-28s %s (%d건)' % ('내부 링크·파일', 'OK' if not bad else 'FAIL', len(bad)))
    for b in bad[:args.max_report]:
        print('   ', b)
    if bad:
        failures.append(('links', bad))

    bad = check_catalog_files()
    print('%-28s %s (%d건)' % ('labs.json 파일 존재', 'OK' if not bad else 'FAIL', len(bad)))
    for b in bad[:args.max_report]:
        print('   ', b)
    if bad:
        failures.append(('catalog-files', bad))

    bad = check_readme_folders()
    print('%-28s %s (%d건)' % ('README 폴더별 개수', 'OK' if not bad else 'FAIL', len(bad)))
    for b in bad[:args.max_report]:
        print('   ', b)
    if bad:
        failures.append(('readme-folders', bad))

    ok, msg = check_i18n_dict()
    print('%-28s %s %s' % ('i18n 사전', 'OK' if ok else 'FAIL', msg))
    if not ok:
        failures.append(('i18n', msg))

    if args.static_only:
        return 1 if failures else 0

    pages = [p for p in all_html() if p not in SKIP_PAGES]
    if args.only:
        pages = [p for p in pages if args.only in p]
    print('\n== 브라우저 검사 (%d페이지 · 워커 %d) ==' % (len(pages), args.workers))

    httpd, port = start_server()
    try:
        results = scan_pages(pages, port, args.workers)
    finally:
        httpd.shutdown()

    bad_pages = []
    total_overflow = 0
    for path in pages:
        r = results.get(path)
        if not r:
            bad_pages.append((path, ['결과 없음'], [], None))
            continue
        errs = [e for e in r['errors'] if not CONSOLE_NOISE.search(e)]
        local = r['local']
        # 네트워크 실패는 '로컬 자산' 검사가 기준이다. 외부 Worker·CDN 이 오리진 문제로
        # 막혔다는 콘솔 메시지(로컬 실패가 없을 때)는 결함이 아니므로 건진다.
        if not local:
            errs = [e for e in errs if not re.search(
                r'(Failed to load resource: net::ERR_(FAILED|ABORTED)|blocked by CORS policy|'
                r'Access to fetch at)', e)]
        over = r['overflow'] or {}
        if errs or local or over.get('over', 0) > 0:
            bad_pages.append((path, errs, local, over))
        total_overflow += 1 if over.get('over', 0) > 0 else 0

    print('페이지 %d개 · 문제 있는 페이지 %d개 · 가로 넘침 %d개'
          % (len(pages), len(bad_pages), total_overflow))
    for path, errs, local, over in bad_pages[:args.max_report]:
        print(' ✗ %s' % path)
        for e in errs[:4]:
            print('    오류:', e)
        for l in local[:4]:
            print('    자산:', l)
        if over and over.get('over', 0) > 0:
            print('    넘침: %dpx (scroll %d / client %d)' % (over['over'], over['scroll'], over['client']))
    if len(bad_pages) > args.max_report:
        print('   … 외 %d페이지' % (len(bad_pages) - args.max_report))
    if bad_pages:
        failures.append(('browser', [p[0] for p in bad_pages]))

    print('\n== 결과 ==')
    if failures:
        print('실패: %s' % ', '.join(n for n, _ in failures))
        return 1
    print('통과 — 정적 검사 + %d페이지 브라우저 검사 모두 이상 없음' % len(pages))
    return 0


if __name__ == '__main__':
    sys.exit(main())
