#!/usr/bin/env python3
"""data/labs.json 하나를 고치고 이 스크립트를 한 번 돌리면 목록이 5곳에 함께 반영됩니다.

    python3 scripts/sync_labs.py            # labs.json -> 5곳 재생성
    python3 scripts/sync_labs.py --check     # 어긋났는지만 확인 (CI용, 어긋나면 종료코드 1)

대상 5곳
  1. index.html                     2D 메인 (탭·세부 영역·실험 카드 + 인라인 5개국어 사전)
  2. index_3d.html                  3D 우주 허브 (LABS_RAW · SUBS)
  3. class/worksheet_archive.html   탐구학습지 목록 (SHEETS)
  4. README.md                      실험·도구 목록
  5. sitemap.xml                    검색 색인 URL

각 파일에서 이 스크립트가 건드리는 곳은 아래 마커 사이뿐입니다. 마커 밖의 CSS·JS·문구·레이아웃은
그대로 두므로 페이지 디자인과 기능은 바뀌지 않습니다.

  index.html                      <!-- LABS:CATALOG -->   … <!-- /LABS:CATALOG -->
                                  /* LABS:I18N */          … /* /LABS:I18N */
  index_3d.html                   /* LABS:RAW */           … /* /LABS:RAW */
                                  /* LABS:SUBS */          … /* /LABS:SUBS */
  class/worksheet_archive.html    /* LABS:SHEETS */        … /* /LABS:SHEETS */
  README.md                       <!-- LABS:BADGE -->      … <!-- /LABS:BADGE -->
                                  <!-- LABS:CATALOG -->    … <!-- /LABS:CATALOG -->
                                  <!-- LABS:GAMES -->      … <!-- /LABS:GAMES -->
  sitemap.xml                     <!-- LABS:URLS -->       … <!-- /LABS:URLS -->

sitemap 의 <lastmod> 는 파일에 이미 적힌 값을 그대로 두고(날짜 갱신은 scripts/update_sitemap.py 담당),
새로 추가된 URL 만 오늘 날짜로 넣습니다. 그래서 --check 는 날짜를 비교하지 않습니다
(비교하려면 --strict-dates).
"""
import argparse
import datetime
import html
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'data', 'labs.json')
LANGS = ['ko', 'en', 'ja', 'zh', 'es']
LANG_IDX = {k: i for i, k in enumerate(LANGS)}
HUB_AREA = {'physics': 'phys', 'chemistry': 'chem', 'biology': 'life',
            'earthscience': 'earth', 'games': 'game', 'tools': 'tools'}


# ----------------------------------------------------------------- helpers
def read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


def split_langs(obj, what):
    """{'ko':..,'en':..} -> list in LANGS order, 모두 있어야 한다."""
    missing = [l for l in LANGS if not obj.get(l)]
    if missing:
        raise SystemExit('%s: 번역이 빠졌습니다 %s -> %s' % (what, missing, obj.get('ko')))
    return [obj[l] for l in LANGS]


def js_str(s):
    """JS 문자열 리터럴. 따옴표가 섞이면 큰따옴표로 감싼다."""
    s = str(s).replace('\\', '\\\\').replace('\n', '\\n').replace('\r', '\\r')
    if "'" in s:
        return '"' + s.replace('"', '\\"') + '"'
    return "'" + s + "'"


def esc(s):
    return html.escape(str(s), quote=False)


def attr(s):
    return html.escape(str(s), quote=True)


# ----------------------------------------------------------------- model
class Catalog(object):
    def __init__(self, data):
        self.data = data
        self.areas = data['areas']
        self.categories = data['categories']
        self.labs = data['labs']
        self.worksheets = data['worksheets']
        self.ui = data.get('uiI18n', {})
        self.area_by_id = {a['id']: a for a in self.areas}
        self.cat_by_id = {c['id']: c for c in self.categories}
        self._validate()

    # --- counts
    def counted(self, labs):
        return [l for l in labs if l.get('type') != 'hof']

    def area_labs(self, area_id):
        return [l for l in self.labs if l['area'] == area_id]

    def cat_labs(self, cat_id):
        return [l for l in self.labs if l['category'] == cat_id]

    def area_count(self, area):
        return len(self.counted(self.area_labs(area['id'])))

    def cat_count(self, cat):
        return len(self.counted(self.cat_labs(cat['id'])))

    def total(self):
        return len(self.counted(self.labs))

    # --- sanity
    def _validate(self):
        seen = set()
        for lab in self.labs:
            for field in ('icon', 'key', 'area', 'category', 'title', 'desc'):
                if not lab.get(field):
                    raise SystemExit('lab %r 에 %s 가 없습니다' % (lab.get('href'), field))
            if lab['area'] not in self.area_by_id:
                raise SystemExit('lab %r 의 area %r 를 areas 에서 찾을 수 없습니다'
                                 % (lab.get('href'), lab['area']))
            if lab['category'] not in self.cat_by_id:
                raise SystemExit('lab %r 의 category %r 를 categories 에서 찾을 수 없습니다'
                                 % (lab.get('href'), lab['category']))
            for name, obj in (('title', lab['title']), ('desc', lab['desc'])):
                if not isinstance(obj, dict):
                    raise SystemExit('lab %r 의 %s 는 5개국어 객체여야 합니다' % (lab.get('href'), name))
            if lab.get('type') != 'hof':
                if not lab.get('href'):
                    raise SystemExit('lab %r 에 href 가 없습니다 (hof 만 href 생략 가능)' % lab.get('key'))
                if lab['href'] in seen:
                    raise SystemExit('href 중복: ' + lab['href'])
                seen.add(lab['href'])
        for cat in self.categories:
            if cat['area'] not in self.area_by_id:
                raise SystemExit('category %r 의 area 를 찾을 수 없습니다' % cat['id'])
        # key uniqueness (index.html 인라인 사전 키)
        keys = [l['key'] for l in self.labs]
        dup = [k for k in set(keys) if keys.count(k) > 1]
        if dup:
            raise SystemExit('실험 i18n 키 중복: %s' % dup)


# ----------------------------------------------------------------- index.html
def gen_index_catalog(c):
    out = ['\n    <!-- 4대 영역 탭 (모바일에서는 가로 스와이프) -->',
           '    <div class="area-tabs-wrap" data-lg-lens="10">',
           '      <div class="area-tabs" id="areaTabs" role="tablist" aria-label="과학 영역">']
    for area in c.areas:
        n = c.area_count(area)
        out.append('        <button type="button" class="%s" data-area="%s" data-count="%d" '
                   'role="tab" aria-selected="false"><span class="area-tab-icon">%s</span>'
                   '<span data-i18n="%s">%s</span><em>%d</em></button>'
                   % (attr(area['tabClass']), area['id'], n, esc(area['icon']),
                      area['key'], esc(area['label']['ko']), n))
    out += ['      </div>',
            '      <div class="subfilter-bar" id="subfilterBar" role="tablist" aria-label="세부 영역"></div>',
            '      <p class="search-note" id="searchNote"></p>',
            '    </div>']

    for ai, area in enumerate(c.areas):
        out.append('')
        out.append('    <div class="area-panel%s" data-area="%s">'
                   % (' active' if ai == 0 else '', area['id']))
        for ci, cat in enumerate([x for x in c.categories if x['area'] == area['id']]):
            if ci:
                out.append('')
            out.append('      <section class="category-container" data-sub="%s" id="sub-%s">'
                       % (cat['id'], cat['id']))
            out.append('        <div class="category-title-wrap">')
            out.append('          <div class="category-title-row"><h2 class="category-title" '
                       'data-i18n="%s">%s</h2><span class="cat-count">%d</span></div>'
                       % (cat['key'], esc(cat['title']['ko']), c.cat_count(cat)))
            out.append('          <p class="category-desc" data-i18n="%s">%s</p>'
                       % (_desckey(cat), esc(cat['desc']['ko'])))
            out.append('        </div>')
            out.append('        <div class="lab-grid">')
            for lab in c.cat_labs(cat['id']):
                out.append('        ' + _index_card(lab))
            out.append('        </div>')
            out.append('      </section>')
        out.append('    </div>')
    out.append('')
    return '\n'.join(out)


def _desckey(cat):
    return cat.get('descKey') or (cat['key'] + 'd')


def readme_areas(c):
    """README 는 과학 영역 → 교실 도구 → (업무 탭) → 게임 순서다."""
    return [a for a in c.areas if a['id'] != 'games'] + [c.area_by_id['games']]


def _index_card(lab):
    inner = ('<div class="lab-card-icon">%s</div><div class="lab-card-text">'
             '<h3 data-i18n="%s">%s</h3><p data-i18n="%sd">%s</p></div>'
             % (esc(lab['icon']), lab['key'], esc(lab['title']['ko']), lab['key'], esc(lab['desc']['ko'])))
    if lab.get('type') == 'hof' or not lab.get('href'):
        extra = ''
        if lab.get('id'):
            extra += ' id="%s"' % attr(lab['id'])
        if lab.get('onclick'):
            extra += ' onclick="%s"' % attr(lab['onclick'])
        return ('<button type="button" class="lab-card%s"%s>%s</button>'
                % (' ' + lab['cardClass'] if lab.get('cardClass') else '', extra, inner))
    return '<a href="%s" class="lab-card">%s</a>' % (attr(lab['href']), inner)


def gen_index_i18n(c):
    order = []
    for area in c.areas:
        order.append(area['key'])
    for cat in c.categories:
        order.append(cat['key'])
        order.append(_desckey(cat))
    for lab in c.labs:
        order.append(lab['key'])
        order.append(lab['key'] + 'd')
    extras = sorted(c.ui.get('en', {}).keys())
    order += [k for k in extras if k not in order]
    lines = ['\nconst I18N = {']
    langs = ['en', 'ja', 'zh', 'es']
    for li, lang in enumerate(langs):
        pairs = []
        for k in order:
            v = _i18n_value(c, k, lang)
            if v is None:
                continue
            pairs.append('%s:%s' % (k, js_str(v)))
        lines.append('%s:{%s}%s' % (lang, ','.join(pairs), ',' if li < len(langs) - 1 else ''))
    lines += ['};', '']
    return '\n'.join(lines)


def _i18n_value(c, key, lang):
    if key in c.ui.get(lang, {}):
        return c.ui[lang][key]
    for lab in c.labs:
        if key == lab['key']:
            return lab['title'][lang]
        if key == lab['key'] + 'd':
            return lab['desc'][lang]
        continue
    for cat in c.categories:
        if key == cat['key']:
            return cat['title'][lang]
        if key == _desckey(cat):
            return cat['desc'].get(lang)
    for area in c.areas:
        if key == area['key']:
            return area['label'][lang]
    raise SystemExit('index.html 인라인 사전: %r(%s) 값을 labs.json 에서 찾을 수 없습니다' % (key, lang))


# ----------------------------------------------------------------- index_3d.html
def hub_order(c):
    ordered = []
    hrefs = {l['href']: l for l in c.labs if l.get('href')}
    for href in c.data.get('hubOrder') or []:
        if href in hrefs and hrefs[href].get('type') != 'hof':
            ordered.append(hrefs[href])
    rest = [l for l in c.labs if l.get('href') and l.get('type') != 'hof'
            and l['href'] not in {o['href'] for o in ordered}]
    return ordered + rest


def hub_sub(c, lab):
    if lab['area'] == 'physics':
        return c.cat_by_id[lab['category']]['key']
    return c.area_by_id[lab['area']]['key']


def gen_hub_raw(c):
    rows = []
    for lab in hub_order(c):
        langs = split_langs(lab['title'], lab['key']) + split_langs(lab['desc'], lab['key'])
        # [href, icon, koT, koD, sub, area, enT, enD, jaT, jaD, zhT, zhD, esT, esD]
        rows.append([lab['href'], lab['icon'], langs[0], langs[5], hub_sub(c, lab),
                     HUB_AREA[lab['area']], langs[1], langs[6], langs[2], langs[7],
                     langs[3], langs[8], langs[4], langs[9]])
    body = json.dumps(rows, ensure_ascii=False, separators=(',', ':'))
    return '\nconst LABS_RAW = %s;\n' % body


def gen_hub_subs(c):
    subs = {}
    for area in c.areas:
        if area['id'] == 'physics':
            for cat in [x for x in c.categories if x['area'] == 'physics']:
                subs[cat['key']] = split_langs(cat['title'], cat['key'])
    for area in c.areas:
        subs[area['key']] = split_langs(area['label'], area['key'])
    body = json.dumps(subs, ensure_ascii=False, separators=(',', ':'))
    return '\nconst SUBS = %s;\n' % body


# ----------------------------------------------------------------- worksheet_archive
def gen_sheets(c):
    body = json.dumps(c.worksheets, ensure_ascii=False, indent=8)
    body = '\n'.join([body.split('\n')[0]] + ['    ' + ln for ln in body.split('\n')[1:]])
    return '\n    var SHEETS = %s;\n' % body


# ----------------------------------------------------------------- README.md
def gen_readme_badge(c):
    return ('\n[![Contents](https://img.shields.io/badge/Contents-%d%%20total-2ecc71?style=flat-square)]'
            '(https://chaneww.github.io)\n' % c.total())


def _readme_bullets(c, area):
    out = []
    for cat in [x for x in c.categories if x['area'] == area['id']]:
        if cat.get('readmeLabel') is None:
            continue
        out.append('')
        out.append('#### %s (%d) — %s' % (cat['readmeLabel'], c.cat_count(cat), cat['readmeSuffix']))
        for lab in c.cat_labs(cat['id']):
            out.append('- ' + _readme_line(lab))
    return out


def _readme_line(lab):
    """README 한 줄. readmeName·readme 가 없으면 제목·설명으로 채운다(새 실험 추가를 쉽게)."""
    name = lab.get('readmeName') or (lab['title']['ko'] + (' 3D' if lab.get('href', '').startswith('labs/') else ''))
    text = lab.get('readme') or lab['desc']['ko']
    return '**%s**: %s' % (name, text)


def gen_readme_catalog(c):
    science = [a for a in c.areas if a['id'] not in ('games', 'tools')]
    tools = c.area_by_id['tools']
    games = c.area_by_id['games']
    out = ['', '## 🔬 탑재된 실험·도구 목록 (총 %d종)' % c.total(), '']
    out.append('가상실험 **%d종**(%s), 교실도구 **%d종**, 게임 **%d종**입니다. '
               '게임 탭에는 게임별 실시간 TOP 10을 모아 보는 **게임 명예의 전당**이 함께 있습니다.'
               % (sum(c.area_count(a) for a in science),
                  ' · '.join('%s %d' % (a['label']['ko'], c.area_count(a)) for a in science),
                  c.area_count(tools), c.area_count(games)))
    out += ['', '| 영역 | 세부 영역 | 개수 |', '| --- | --- | --- |']
    for area in readme_areas(c):
        if area.get('tableSubParts'):
            cats = [x for x in c.categories if x['area'] == area['id']]
            sub = ' · '.join('%s %d' % (part, c.cat_count(cat))
                             for part, cat in zip(area['tableSubParts'], cats))
        else:
            sub = area.get('tableSub', '')
        out.append('| %s | %s | %d%s |' % (area['readmeLabel'], sub, c.area_count(area),
                                           area.get('countSuffix', '')))
    out.append('| **합계** | | **%d** |' % c.total())
    out += ['', '모든 실험 파일은 2D 메인의 세부 영역과 같은 '
                '`labs/{영역}/{세부 영역}/` 폴더에 있습니다.', '']
    for area in readme_areas(c):
        if area['id'] == 'games':
            continue
        out += ['### %s (%d) — %s' % (area['readmeLabel'], c.area_count(area), area['readmeSuffix']), '']
        if area['id'] == 'tools':
            cats = [x for x in c.categories if x['area'] == 'tools']
            joined = ' 과 '.join('**%s(%d)**' % (cat['readmeLabel'], c.cat_count(cat)) for cat in cats)
            out += ['메인 「교실도구」 탭은 세부 영역 칩으로 %s 로 나뉩니다. '
                    '칩을 누르면 해당 묶음만, 「전체」를 누르면 %d종이 모두 보입니다.'
                    % (joined, c.area_count(area)), '']
        bullets = _readme_bullets(c, area)
        if bullets and bullets[0] == '':
            bullets = bullets[1:]
        out += bullets
        out.append('')
    out.append('')
    return '\n'.join(out)


def gen_readme_games(c):
    area = c.area_by_id['games']
    out = ['', '### %s (%d) — %s' % (area['readmeLabel'], c.area_count(area), area['readmeSuffix']), '']
    for lab in c.cat_labs('play'):
        out.append('- ' + _readme_line(lab))
    out.append('')
    return '\n'.join(out)


# ----------------------------------------------------------------- sitemap.xml
def sitemap_entries(c):
    labs = [l['href'] for l in c.labs if l.get('sitemap') and l.get('href')]
    first = sorted(h for h in labs if h.startswith('labs/'))
    rest = sorted(h for h in labs if not h.startswith('labs/'))
    return first + rest


def _existing_lastmod(text):
    return dict(re.findall(r'<loc>https://chaneww\.github\.io/([^<]*)</loc><lastmod>([^<]*)</lastmod>', text))


def gen_sitemap(c, current_text):
    dates = _existing_lastmod(current_text)
    today = datetime.date.today().isoformat()
    out = ['']
    for href in sitemap_entries(c):
        out.append('  <url><loc>https://chaneww.github.io/%s</loc><lastmod>%s</lastmod>'
                   '<priority>0.8</priority></url>' % (href, dates.get(href, today)))
    out.append('')
    return '\n'.join(out)


# ----------------------------------------------------------------- regions
REGIONS = [
    ('index.html', '<!-- LABS:CATALOG -->', '<!-- /LABS:CATALOG -->', gen_index_catalog),
    ('index.html', '/* LABS:I18N */', '/* /LABS:I18N */', gen_index_i18n),
    ('index_3d.html', '/* LABS:RAW */', '/* /LABS:RAW */', gen_hub_raw),
    ('index_3d.html', '/* LABS:SUBS */', '/* /LABS:SUBS */', gen_hub_subs),
    ('class/worksheet_archive.html', '/* LABS:SHEETS */', '/* /LABS:SHEETS */', gen_sheets),
    ('README.md', '<!-- LABS:BADGE -->', '<!-- /LABS:BADGE -->', gen_readme_badge),
    ('README.md', '<!-- LABS:CATALOG -->', '<!-- /LABS:CATALOG -->', gen_readme_catalog),
    ('README.md', '<!-- LABS:GAMES -->', '<!-- /LABS:GAMES -->', gen_readme_games),
]


def apply_regions(c, texts):
    """texts: {path: content} -> 새 content. 마커가 없으면 알려준다."""
    problems = []
    for path, start, end, gen in REGIONS:
        text = texts[path]
        if start not in text or end not in text:
            problems.append((path, start))
            continue
        body = gen(c)
        i = text.index(start) + len(start)
        j = text.index(end, i)
        j = text.rindex('\n', 0, j) + 1          # 끝 마커 줄의 들여쓰기는 그대로 둔다
        texts[path] = text[:i] + body + text[j:]
    # sitemap last
    path, start, end = 'sitemap.xml', '<!-- LABS:URLS -->', '<!-- /LABS:URLS -->'
    text = texts[path]
    if start not in text or end not in text:
        problems.append((path, start))
    else:
        i = text.index(start) + len(start)
        j = text.index(end, i)
        j = text.rindex('\n', 0, j) + 1
        texts[path] = text[:i] + gen_sitemap(c, texts[path]) + text[j:]
    if problems:
        raise SystemExit('마커를 찾지 못했습니다: %s\n'
                         '각 파일에 마커를 먼저 넣어 주세요.' % problems)
    return texts


def strip_dates(text):
    return re.sub(r'<lastmod>[^<]*</lastmod>', '<lastmod>x</lastmod>', text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='어긋났는지만 확인 (어긋나면 종료코드 1)')
    ap.add_argument('--strict-dates', action='store_true', help='sitemap lastmod 까지 비교')
    ap.add_argument('--quiet', action='store_true')
    args = ap.parse_args()

    with open(SRC, encoding='utf-8') as f:
        data = json.load(f)
    c = Catalog(data)

    files = ['index.html', 'index_3d.html', 'class/worksheet_archive.html', 'README.md', 'sitemap.xml']
    before = {p: read(p) for p in files}
    after = dict(before)
    apply_regions(c, after)

    changed = [p for p in files if after[p] != before[p]]
    stale = []
    for p in changed:
        a, b = before[p], after[p]
        if not args.strict_dates and p == 'sitemap.xml':
            if strip_dates(a) == strip_dates(b):
                continue
        stale.append(p)

    if args.check:
        if stale:
            print('✗ labs.json 과 어긋난 파일: %s' % ', '.join(stale))
            for p in stale:
                _print_first_diff(before[p], after[p], p)
            print('  고치려면: python3 scripts/sync_labs.py')
            return 1
        if not args.quiet:
            print('✓ 5곳 모두 labs.json 과 같습니다 (실험 %d종 · 카테고리 %d개 · 학습지 %d장)'
                  % (c.total(), len(c.categories), len(c.worksheets)))
        return 0

    for p in changed:
        with open(os.path.join(ROOT, p), 'w', encoding='utf-8') as f:
            f.write(after[p])
    if not args.quiet:
        if changed:
            print('✓ 갱신: %s' % ', '.join(changed))
        else:
            print('✓ 이미 labs.json 과 같습니다 (바뀐 파일 없음)')
        print('  실험 %d종 · 카테고리 %d개 · 학습지 %d장'
              % (c.total(), len(c.categories), len(c.worksheets)))
    return 0


def _print_first_diff(a, b, path):
    la, lb = a.split('\n'), b.split('\n')
    for i in range(max(len(la), len(lb))):
        x = la[i] if i < len(la) else '<EOF>'
        y = lb[i] if i < len(lb) else '<EOF>'
        if x != y:
            print('  %s:%d' % (path, i + 1))
            print('    지금: %s' % x[:160])
            print('    labs.json: %s' % y[:160])
            return


if __name__ == '__main__':
    sys.exit(main())
