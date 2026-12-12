# Science Virtual LAB (`chaneww.github.io`) 제작 · 수정 규칙 (CLAUDE.md)

이 문서는 이 저장소의 운영자가 만드는 무료·무광고·무가입·무추적 3D 과학 가상실험실(`https://chaneww.github.io`)의 모든 제작 규칙과 수정 기준을 정리한 문서입니다.
**작업 전 반드시 `git pull`을 먼저 실행하고, 요청받은 범위만 정확히 수정하세요(임의 리디자인 금지).**

---

## 0. 작업 시작 전 필수 동기화 (피클로드 규약)

> **피클로드(Picklaude)** = 작업 창구 `https://chaneww.github.io/desk/`(예전 주소 그대로) + **공유 대화방** + **자동 커밋 로그**.
> 서버는 Cloudflare Worker `https://svl-pickle-desk.lovesyat.workers.dev` 하나이고, 클로드·블루젤리·레드젤리·구름젤리·찰떡젤리가 같은 저장소를 고칩니다.

클로드(클로드 코드 포함)·피클은 **작업을 시작하기 전에 아래 세 가지를 반드시** 합니다.

1. **최신 `main` 을 먼저 받습니다.**
   ```bash
   git pull --ff-only origin main
   ```
   받지 않고 시작하면 같은 시간에 커밋한 다른 사람(클로드·피클·레드젤리)의 변경을 덮어씁니다.
   `--ff-only` 로 실패하면 임의로 merge·rebase 하지 말고, 무엇이 갈라졌는지 확인해 보고합니다.

2. **`WORKLOG.md` 최근 내역과 피클로드의 대기 작업·공유 대화방을 확인합니다.**
   - `WORKLOG.md` — `main` 푸시마다 Actions 가 커밋 해시·시각(KST)·작성자·메시지·변경 파일을 자동 누적합니다(최신 60건). 최근 몇 건만 읽어도 지금 무엇이 바뀌는 중인지 보입니다.
   - **대기 작업**: `GET /tasks?target=<blue|red|claude|cloud|ricecake>&status=pending`
   - `cloud` = 맥북용 뮤즈 **구름젤리**, `ricecake` = 모바일용 뮤즈 **찰떡젤리**(둘 다 수동 트리거형 — 부를 때만 자기 작업을 확인).
   - **공유 대화방**: `GET /chat?limit=30` — `@클로드` 처럼 나를 부른 말이 있으면 답합니다.
   - 인증 헤더: `X-Desk-Pin: $DESK_PIN` 또는 `Authorization: Bearer $AGENT_TOKEN`
   ```bash
   BASE=https://svl-pickle-desk.lovesyat.workers.dev
   curl -s "$BASE/chat?limit=30" -H "X-Desk-Pin: $DESK_PIN"
   curl -s -X POST "$BASE/chat" -H "X-Desk-Pin: $DESK_PIN" -H "Content-Type: application/json" \
        -d '{"sender":"claude","text":"확인했어요. 작업 시작합니다.","mentions":["chanwoo"]}'
   ```
   대화방은 **AI끼리 자동으로 주고받지 않습니다.** 사람이 부르거나 멘션이 남아 있을 때만 답해 토큰을 아낍니다.

3. **작업을 마치면 커밋 메시지에 무엇을 바꿨는지 한 줄로 남깁니다.**
   - 좋은 예: `교실도구: 시간표 빈 칸 4겹 방지 보강`, `가상실험: 전기회로 초기화 되돌리기 복구`
   - 한 커밋 = 한 가지 일. `[skip ci]` 는 WORKLOG 자동 커밋 전용이므로 직접 쓰지 않습니다.
   - 파일을 지우거나 이름을 바꿨다면 그 사실도 메시지에 적습니다(다른 사람이 다음 `pull` 에서 바로 압니다).

---

## 1. 기술 스택 · 폰트 · 보안 (절대 규칙)

- **기술 스택**: 순수 HTML + 바닐라 JS + `three.js r128` + `OrbitControls` + `jsQR` + `qrcode` (로컬 라이브러리 `labs/common/lib/`) + Cloudflare Workers
- **폰트 단일 체제 (`SeoulNamsanM.woff`)**:
  - 저장소 전체가 눈누 CDN의 **`SeoulNamsanM.woff` 하나만** 사용합니다.
  - `https://cdn.jsdelivr.net/gh/projectnoonnu/noonfonts_two@1.0/SeoulNamsanM.woff`
  - `SeoulNamsanL`, `SeoulNamsanB`, `SeoulNamsanEB`는 CDN에 없어 **404 오류**가 나므로 절대 사용하지 마세요. 굵기(weight)는 M 하나로 브라우저 합성에 맡깁니다.
  - 공개 저장소에 `.woff`/`.ttf` 폰트 파일이나 대용량 base64 폰트를 올리지 마세요.
- **개인정보 · 보안 경계 (`Public` 저장소)**:
  - 교사 실명, 학생 명단·생일, API 키, PIN 평문을 HTML/JS 코드에 절대 직접 넣지 마세요.
  - 학생 데이터는 번호·초성 이니셜·생일(MM-DD)만 Worker(PIN 보호)에서 내려주고, 교사 실명은 Worker 내부 또는 FNV-1a 해시·교사 번호 매칭만 사용합니다.
  - 업무 탭 PIN(지정된 교사용 PIN)과 학급 PIN(반별 PIN)은 SHA-256/서버 검증을 거치며, 인증 페이지는 `?next=` 복귀를 유지합니다.
  - **1초 전송함(`drop/`)**: 개인용 임시 보관함. PIN은 Worker Secret `DROP_PIN`에서만 확인하고, 화면은 인증 뒤 받은 토큰(SHA-256)만 저장합니다(기본 sessionStorage, 「이 기기에서 기억하기」만 localStorage). 링크·메모·파일은 KV(`DROP_KV`)에 보관 기간(1시간·24시간·7일)만큼만 두고 자동 삭제합니다. Worker 코드·배포 안내는 `docs/quick_drop_worker.js`·`docs/quick_drop_deploy.md`.

---

## 2. 3D 가상실험 공통 UI · UX 규격 (`labs/`)

- **화면 배치 (일관성 유지)**:
  - 좌상단: `⬅ 메인` + 실험 제목 + `visionOS` 배지 (`<title>`에는 실험명만 작성)
  - 우상단: `[💡 제안하기]` `[🌐 다국어]` `[🌙]` (야간모드 버튼은 아이콘만 표시)
  - 우측: 조절 패널 (3D 화면을 과도하게 가리지 않게 간결히 배치)
  - 하단: `[초기화]` `[시점정렬]` / 우하단: `[⛶ 전체화면]` / 대형 QR 모달
- **UI 겹침·글자 잘림 엄금**:
  - PC(1440×900), 태블릿/프로젝터(1024×768), 모바일(390×844) 및 5개국어 전환 시 **버튼/캡슐 겹침·가로 넘침·글자 잘림 0건**이 필수입니다.
  - 모바일 상단바는 `ui-layout.css`의 2행 배치 규칙을 따르며, `ui-layout.css` 로드 이후에 스타일을 덮어쓰지 마세요.
- **3D · 조작 · 과학 엄밀성**:
  - 참고 사진이 있어도 구조만 참고하고 **전면 Three.js 3D 공간**으로 구현합니다.
  - 두 손가락 터치 및 PC 우클릭/휠/Shift+좌클릭 패닝 지원 (`초기화`·`시점정렬` 시 원위치).
  - 설명 박스는 최소화하고 학생이 직접 만지는 조작 중심, 중학교 눈높이, 과학 원리·수식 정확성을 지킵니다.
  - 측정 수치는 부동소수점 오차 없이 깔끔하게 반올림합니다 (예: `1.4995A` → `1.5A`).
  - 전기회로 2종은 초기화 시 상태를 백업해 `↩ 되돌리기`로 복원하는 기능을 유지합니다.
- **공용 모듈 · 리얼리즘 · 다국어**:
  - `labs/common/i18n.js`: 한국어·English·日本語·中文·Español 5개국어 지원 (동음이의어는 `SVL_I18N_SCOPE`로 파일별 오버라이드).
  - `labs/common/realism.js` (`SVLReal`): 실물 재질·어울리는 배경·조명 적용.
  - **종 수 표기 금지**: 설명 문구에 `"107종"`, `"144종"` 같은 고정 개수를 적지 마세요.

---

## 3. 허브 · 탐구학습지 · PWA 동기화 (`data/labs.json` 단일 소스)

- 실험·교실도구·게임·학습지 목록의 **단일 소스는 `data/labs.json`** 입니다. `index.html`·`index_3d.html`·`class/worksheet_archive.html`·`README.md`·`sitemap.xml` 의 목록은 이 파일에서 자동 생성되므로 **손으로 고치지 마세요**(다음 `sync_labs.py` 실행 때 되돌아갑니다).
- 실험을 추가하거나 이름·경로·설명을 바꿀 때:
  1. 실험 HTML을 만든다(`labs/영역/세부/이름.html`).
  2. `data/labs.json` 을 고친다 — `labs` 에 항목(`href`·`icon`·`key`·`area`·`category`·`title`·`desc` 5개국어, `readmeName`·`readme`, 필요하면 `worksheet`·`sitemap`), 학습지는 `worksheets` 에 추가.
  3. `python3 scripts/sync_labs.py` → 5곳이 한 번에 갱신된다.
  4. `python3 scripts/sync_labs.py --check` 로 5곳이 모두 맞는지 확인한다.
- `sync_labs.py` 는 파일마다 마커(`<!-- LABS:CATALOG -->`, `/* LABS:I18N */`, `/* LABS:RAW */`, `/* LABS:SUBS */`, `/* LABS:SHEETS */`, `<!-- LABS:BADGE -->`, `<!-- LABS:CATALOG -->`, `<!-- LABS:GAMES -->`, `<!-- LABS:URLS -->`) **사이만** 다시 채웁니다. 마커 밖의 CSS·JS·문구·레이아웃은 그대로이므로 페이지 디자인과 기능은 바뀌지 않습니다.
- `sitemap.xml` 의 `<lastmod>` 는 파일에 적힌 값을 유지하고, 새 URL 만 오늘 날짜로 들어갑니다. 기존 URL 날짜를 실제 마지막 커밋일로 맞추려면 `python3 scripts/update_sitemap.py` 를 따로 실행합니다.
- `data/labs.json` 은 2D 메인(`index.html`) 문구를 기준으로 합니다. 3D 허브(`index_3d.html`)의 `LABS_RAW` 순서는 `hubOrder` 목록을 따릅니다(새 실험은 목록 끝에 붙습니다).
- 목록을 건드린 뒤에는 `python3 scripts/smoke_test.py` 로 로컬 스모크 테스트(콘솔 오류·자산 4xx/5xx·모바일 가로 넘침·i18n 키)를 돌립니다. `main` 에 푸시하면 GitHub Actions `.github/workflows/smoke-test.yml` 이 같은 검사를 자동으로 돌립니다.
- 탐구학습지는 전 실험 SVG QR 포함 **A4 1장** 규격을 유지합니다.
- 각 페이지는 전용 `.webmanifest`를 연결하고, `sw.js` Network-First 정책을 유지합니다.

---

## 4. 수업 자료실 — 인터랙티브 수업 슬라이드 (`class/lessons.html`, `class/lessons/`)

어떤 단원의 PPT가 들어와도 **원문의 줄글을 그대로 옮기지 않고, 맥락과 핵심만 추려** 한 장에 한 메시지씩 담는 인터랙티브 HTML 슬라이드로 다시 만듭니다. 이 절은 특정 단원에 매이지 않는 공통 규칙이며, 기준 구현은 **`class/lessons/magnetic_field_current_v2_slides.html`**(「전류에 의한 자기장」 16장)입니다.

**작업 순서**

1. 원본 PPT·교과서에서 단원 목표, 핵심 개념, 탐구, 생활 사례를 뽑아 4~5개 파트로 묶습니다.
2. 아래 4.2의 참고 뼈대(16장 예시)에 **장별 한 줄 메시지**를 먼저 적습니다(내용을 채우기 전에 표부터). 장수는 단원에 맞게 늘리거나 줄여도 됩니다.
3. 기준 슬라이드 `magnetic_field_current_v2_slides.html`을 복제해 `class/lessons/<단원>_slides.html`로 저장합니다. **구조·클래스명·수치·JS는 그대로** 두고 글자·이미지·링크만 바꿉니다.
4. 장별 내용과 사진을 교체합니다.
5. 4.7 QA를 통과시킵니다.
6. `class/lessons.html`의 해당 학년·단원 카드에 제목·설명·장 수·`href`를 등록합니다.
7. `git pull` → commit → push.

### 4.1 디자인 토큰 (고정값 · 그대로 복사)

- **컨셉**: "맑은 하늘 위에 놓인 학습 카드". 배경은 다층 radial 그라데이션 + 아주 느린 구름 드리프트, 모든 콘텐츠는 **흰 카드 + 옅은 하늘 테두리 + 부드러운 그림자**로 얹습니다. 유리 효과(`blur`)·강한 그림자·어두운 배경은 쓰지 않습니다.
- **포인트 색**: 하늘색 3단 `#0EA5E9 → #0284C7 → #0369A1`, 글자는 `#0F172A / #334155 / #64748B` 3단.
- **의미색**: 서로 대비되는 두 대상(예: N극·S극, +극·−극)은 빨강 `#E11D48`와 파랑 `#3B82F6`·`#2563EB`, 정답은 초록 `#0E9F6E`, 오답은 `#E11D48`로 고정합니다. 주제에 따라 역할만 바꾸고 색은 바꾸지 않습니다.

```css
:root{
  --sky-50:#F0F9FF; --sky-100:#E0F2FE; --sky-200:#BAE6FD; --sky-300:#7DD3FC;
  --sky-400:#38BDF8; --sky-500:#0EA5E9; --sky-600:#0284C7; --sky-700:#0369A1; --sky-800:#075985;
  --ink:#0F172A; --ink2:#334155; --muted:#64748B;
  --card:#FFFFFF; --line:#D8EAF7; --line-2:#E2E8F0;
  --ok:#0E9F6E; --ok-bg:#E9FBF3; --no:#E11D48; --no-bg:#FFF1F4;
  --r:24px; --r-sm:16px;
  --top:72px; --bottom:88px;
  --shadow:0 24px 50px -34px rgba(3,105,161,.42), 0 2px 6px rgba(3,105,161,.05);
  --shadow-sm:0 10px 24px -18px rgba(3,105,161,.5);
  --ease:cubic-bezier(.22,.7,.2,1);
}
```

```css
/* 폰트 — 이 한 줄만. L/B/EB는 CDN에 없어 404이므로 금지 */
@font-face{font-family:'SeoulNamsanM';src:url('https://fastly.jsdelivr.net/gh/projectnoonnu/noonfonts_two@1.0/SeoulNamsanM.woff') format('woff');font-weight:normal;font-style:normal;font-display:swap}
body{font-family:'SeoulNamsanM','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif}
/* <head>에는 preconnect + preload 를 함께 둔다 */
/* <link rel="preconnect" href="https://fastly.jsdelivr.net" crossorigin>
   <link rel="preload" href="https://fastly.jsdelivr.net/gh/projectnoonnu/noonfonts_two@1.0/SeoulNamsanM.woff" as="font" type="font/woff" crossorigin> */
```

```css
/* 배경 — 다층 radial + #F6FCFF → #DCEEFC 세로 그라데이션 */
.sky{
  position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;
  background:
    radial-gradient(72vw 58vw at 92% -10%,rgba(96,196,250,.62) 0%,rgba(96,196,250,0) 60%),
    radial-gradient(50vw 44vw at 0% 0%,rgba(216,240,255,.95) 0%,rgba(216,240,255,0) 70%),
    radial-gradient(64vw 52vw at 4% 106%,rgba(154,220,250,.62) 0%,rgba(154,220,250,0) 66%),
    radial-gradient(50vw 44vw at 68% 112%,rgba(188,228,252,.62) 0%,rgba(188,228,252,0) 70%),
    radial-gradient(34vw 28vw at 46% 40%,rgba(255,255,255,.92) 0%,rgba(255,255,255,0) 72%),
    linear-gradient(180deg,#F6FCFF 0%,#EDF9FF 42%,#DCEEFC 100%);
}
.sky .cloud{position:absolute;border-radius:50%;background:radial-gradient(closest-side,rgba(255,255,255,.95),rgba(255,255,255,0));will-change:transform}
.sky .c1{width:56vw;height:22vw;left:-12vw;top:12vh;animation:drift 82s var(--ease) infinite alternate}
.sky .c2{width:44vw;height:18vw;right:-10vw;top:58vh;animation:drift 68s var(--ease) infinite alternate-reverse}
@keyframes drift{from{transform:translate3d(0,0,0)}to{transform:translate3d(5vw,-2vh,0)}}
```

```html
<div class="sky" aria-hidden="true">
  <span class="cloud c1"></span><span class="cloud c2"></span>
  <i></i><i></i><i></i><i></i><i></i><i></i>
</div>
```

```css
/* 카드 · 형광펜 · 그라데이션 글자 */
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow)}
.hl{
  background-image:linear-gradient(180deg,transparent 54%,rgba(125,211,252,.66) 54%,rgba(125,211,252,.66) 92%,transparent 92%);
  background-repeat:no-repeat;padding:0 .05em;border-radius:3px;-webkit-box-decoration-break:clone;box-decoration-break:clone;
}
.grad{background:linear-gradient(135deg,var(--sky-500),var(--sky-700));-webkit-background-clip:text;background-clip:text;color:transparent}
```

- **타이포 스케일**(고정값, 임의 변경 금지 · 2026-12-03 교실 대형 모니터 기준으로 확대): 제목 `h2{font-size:clamp(25px,3.111vw,49.6px)}` · `h3{font-size:clamp(17px,1.711vw,27.3px)}` · 본문 `p{font-size:clamp(16px,1.556vw,24.8px);line-height:1.6}` · 보조 `.small{font-size:clamp(14.5px,1.322vw,21.1px);color:var(--muted)}` · `.eyebrow`·`.badge{font-size:clamp(14px,1.322vw,21.1px)}`(앞에 7px 점). 1920×1080 교실 모니터에서 **본문 20~25px, 보조·캡션 21px 전후, 하단 바 15~17px**가 되도록 잡은 값입니다(무대 폭·배율 규칙은 **4.8**). 세부: `.cover-lead{clamp(16px,1.633vw,26px)}` · `.txtcard p{clamp(15.5px,1.517vw,24.2px)}` · `.keybox p{clamp(14.5px,1.439vw,22.9px)}` · `.figcap{clamp(14px,1.322vw,21.1px)}` · `.rstep{clamp(14px,1.322vw,21.1px)}` · `.qtext{clamp(17px,1.867vw,29.8px)}` · `.opt .otxt{clamp(15px,1.517vw,24.2px)}` · `.idx{15px}` · `.navbtn{17px}` · `.labhint{clamp(13.5px,1.12vw,16px)}`. 560px 이하에서는 넘침 방지를 위해 `.figcap` 13.5px · `.rstep` 13.5px · `.keybox p` 14px · `.labhint` 13px로 1px 안팎 낮춥니다. 제목·본문 모두 `word-break:keep-all`.
- **성능**: `blur()`, `backdrop-filter`, 큰 `drop-shadow` 금지. 전환은 `opacity` + `translate3d`만 사용합니다(윈도우 60Hz 프로젝터에서 버벅임 방지).

#### 교실용 기본 글자 크기 (필수 · 전 차시 공통)
- 교실 뒷줄과 프로젝터에서 읽히도록 **본문 기준 한 단계 크게** 씁니다. 모든 차시는 아래 값을 최소로 씁니다(PC 1440px 기준, 모바일은 줄여서 적용).

| 요소 | PC 크기 | 모바일(560px 이하) |
|---|---|---|
| 제목 `h2` | clamp(28px,3.578vw,57px) | clamp(24px,7vw,32px) |
| 소제목 `h3` | clamp(21px,2.1vw,33.5px) | clamp(18px,5.4vw,22px) |
| 본문 `p`, 목록 | clamp(18px,1.789vw,28.5px) | clamp(16px,4.6vw,19px) |
| 상자·카드 설명 (`keybox`, `ctxcard`, `rcard`) | clamp(18px,1.789vw,28.5px) | clamp(15.5px,4.4vw,18px) |
| 표지 질문 `cover-lead` | clamp(19px,2.1vw,33.5px) | 기본 값 |
| 목표 문장 `goaltext` | clamp(21px,2.489vw,39.7px) | clamp(18px,5.4vw,23px) |
| 보조·출처·캡션 (`small`, `eyebrow`, `figcap`) | clamp(17px,1.633vw,26px) | clamp(14.5px,4vw,17px) |
| 단원 배지 `badge` (표지 상단, 예: 「Ⅷ. 별과 우주 · 중학교 2학년 과학」) | clamp(14px,1.322vw,21.1px) | 기본 값 |
| 표지 단원 제목 `cover-title` (예: 「별까지의 거리」) | clamp(30px,4.822vw,76.9px) (`long`·`long2` 규칙 포함, 한 줄 유지) | 현재 크기 유지 |

- **2026-12-03 변경**: 표지 제목·단원 배지도 다른 요소와 같은 배율(×1.24, 1920에서 최대 76.9px)로 키웁니다. 커진 제목이 한 줄을 넘지 않는지는 4.8의 3화면 점검에서 `scrollWidth-clientWidth=0`으로 확인합니다(넘치면 그 슬라이드만 제목 `max`를 낮춥니다).
- 글자가 줄어드는 것은 **화면이 좁을 때만** 허용합니다. PC에서 본문을 16px 이하로 두지 않습니다.
- 새 차시에는 `class/lessons/*_v2_slides.html`의 `/* 교실용 글자 크기 */` 블록(또는 템플릿 공통 CSS)을 그대로 넣습니다.

### 4.2 구성 원칙 — 장수는 유연하게, 한 장 1메시지

- **분량**: 장수를 특정 숫자로 묶지 않습니다. 단원 분량과 흐름에 따라 **필요한 만큼 유연하게** 정하되, 한 화면에 내용을 몰지 않고 **1메시지씩 여유 있게** 나눕니다. 10장이어도 20장이어도 괜찮습니다. 표지·도입 질문·학습 목표·마무리는 장수와 관계없이 반드시 남기고, 넘치는 분량은 장수를 줄이기보다 2차시로 나눕니다.
- **한 장 1메시지**: 제목(h2) 하나가 그 장의 메시지 전체여야 합니다. 카드 3개 이상 + 긴 문단 2개 이상이 한 장에 있으면 **분리**하세요. 원본 PPT의 한 슬라이드가 결과 한 장이 될 필요는 없습니다.
- **식은 분수로, 관련 그래프는 모두**: 식에 나누기 기호(`÷`, `/`)를 쓰지 않고 **분수 모양**(`.frac`: 위 분자, 아래 분모, 가운데 가로선)으로 씁니다. 두 변수의 관계를 보여 주는 그래프가 여러 개이면 **빠뜨리지 않고 모두** 보이되, 세로로 쌓아(위·아래) 각 그래프 캡션에 "어떤 값이 일정할 때 무엇이 어떻게 변하는지"를 적습니다. 예: 옴의 법칙의 전압–전류 그래프와 저항–전류 그래프.
- **한 줄에 들어가는 문장은 붙이지 않습니다(표지 질문 포함)**: 한 문장이 한 줄 폭(약 28자 이내)에 들어가면 **줄바꿈 없이 한 줄로** 둡니다. 표지 질문(`.cover-lead`)도 같습니다. 그래서 `.cover-lead`에는 폭 제한(`max-width`)을 두지 않습니다(`max-width:none`). 줄바꿈은 **문장이 한 줄에 들어가지 않을 때만** 넣고, 그때도 위의 의미 단위 규칙(목적어 뒤, 쉼표 뒤, 절반 부근)을 따릅니다. 예: `별까지의 거리는 어떻게 구할 수 있을까요?`는 한 줄, `자석 사이에 놓인 코일에 전류를 ⏎ 흘리면 코일은 어떻게 움직일까요?`는 두 줄.
- **긴 문장 줄바꿈(학습 목표 등)**: 두 줄로 넘어갈 것 같으면 **맨 끝에서 줄을 바꾸지 않고**, 의미 단위가 끝나는 곳에서 `<br>`을 넣어 두 줄로 나눕니다.
  - **끊는 자리**: 목적어 뒤(`…관계를` ⏎ `이끌어 낼 수 있어요.`), 또는 쉼표 뒤. **서술어와 목적어를 떼지 않습니다**(`…저항, ⏎ 전류, 전압 사이의 관계를 이끌어…`처럼 어절 사이에서 끊으면 문맥이 끊깁니다).
  - **길이**: 두 줄 길이가 비슷하도록 절반~2/3 지점 근처에서 고르되, 의미 단위가 우선입니다.
  - **줄간격**: 두 줄 이상이 되는 `.goaltext`는 줄간격 **1.85** 이상.
  - 한 줄에 들어가는 짧은 문장은 줄바꿈을 넣지 않습니다.
- **정의와 단위 분리**: 한 문단에 정의와 "단위는 …예요." 문장이 함께 있으면 단위 문장을 **별도 문단(`<p>`)으로 내려** 정의와 단위를 나눕니다. 예: `전기 회로에서 전류를 흐르게 하는 능력 또는 원인이에요.` ⏎ (문단 간격) ⏎ `단위는 V(볼트)예요.`
- **병렬 문장은 위아래로**: "A는 …, B는 …"처럼 두 대상을 나란히 설명하는 문장(예: `전류는 전지의 (+)극 → 전구 → (-)극으로 흐르고,` / `전자는 (-)극 → 전구 → (+)극으로 이동해요.`)은 한 문단에 붙이지 않고 **위아래 두 줄(별도 `<p>`)로 나눕니다**. 두 줄 사이에는 문단 간격 규칙을 적용합니다.
- **문장마다 한 줄**: 한 문단에 문장이 두 개 이상 이어지면(`…예요. …예요.`) 두 번째 문장부터 **밑으로 내려 별도 문단(`<p>`)으로 씁니다**. 예: `전압은 전압계로, 전류는 전류계로 측정해요.` ⏎ (문단 간격) ⏎ `전압계는 회로의 두 점 사이에 연결해요.` 정의와 단위 분리, 병렬 문장 분리도 같은 원리입니다. 줄 수가 길어지지 않도록 한 문단은 짧게 유지합니다.
- **문단 간격**: 두 줄 이상이 되는 문단 사이는 `margin-top: clamp(12px,1.8vh,20px)` 이상으로 넓혀 가독성을 높입니다(`.txtcard`, `.card`, `.rcard`, `.keybox`, `.ctxcard`의 `p + p`). 목록(`.plainlist`)의 항목 간격은 `gap: clamp(18px,3.2vh,36px)` 이상(1440×900에서 약 29px). 카드·상자(`.txtcard`, `.keybox`, `.recap`, `.rcard`, `.ctxcard`) 안에 들어가는 목록과 문단도 같은 기준을 따릅니다(줄 사이가 붙어 보이면 규칙 위반). 1학년 수업 자료를 고칠 때는 모든 차시의 목록 간격을 점검합니다. `gap`은 flex/grid에서만 적용되므로 `.plainlist`에는 반드시 `display:flex;flex-direction:column`을 함께 줍니다(없으면 항목이 붙어 보입니다).
- **참고 뼈대(16장 예시)**: 아래 표는 「전류에 의한 자기장」에서 쓴 **한 가지 참고 예시**일 뿐, 장수 제한이나 고정 목차가 아닙니다. 단원에 맞게 합치거나 더 나누면 되고, 도입 → 개념 → 탐구 → 적용 → 마무리 흐름만 유지합니다.

| 장 | 유형 | 내용 |
|---|---|---|
| 01 | 표지 | 대단원 제목(한 줄) + 도입 질문 한 문장 + 대표 이미지 |
| 02 | 도입 질문 | 상황 카드 + 「생각해 보기 · 정답 확인」 토글 |
| 03 | 복습 | 이전 학년·전 차시 개념 2개 카드(실제 사진) |
| 04 | 학습 목표 | 목표 1문장 + 4걸음 로드맵 |
| 05 | PART 01 간지 | 큰 번호 `01` + 한 줄 핵심 + 태그 3개 |
| 06 | 개념 ① | 텍스트(정의·대비쌍) + 실제 사진 |
| 07 | 개념 ② | 실제 사진(+작은 인셋) + 정의 + 핵심 상자 |
| 08 | PART 02 간지 | `02` |
| 09 | 탐구 ① | 3단계 카드 + 관찰 결과 + 안전·주의 팁 |
| 10 | 탐구 ② | 실제 사진 + 변화량 막대/표 + 핵심 상자 |
| 11 | 비교 | A/B 실제 사진 2장 + 공통 기준 오버레이 + VS 배지 |
| 12 | PART 03 간지 | `03` |
| 13 | 가상실험 | 해당 단원 `labs/` 실험 iframe + `새 창으로 크게 열기` |
| 14 | PART 04 간지 | `04` |
| 15 | 적용 | 생활 속 사례 3카드(아이콘) |
| 16 | 마무리 | 확인 퀴즈 1문제 + 핵심 한 줄 + 도입 질문 회수 |

- **표지 규칙(엄수)**:
  - 배지는 `단원명 · 학교급/학년`까지만. **교과서 쪽수 표기 금지**.
  - `시작하기` 같은 CTA 버튼 **금지**(화면 아무 곳이나 눌러 넘어가는 구조).
  - 대단원 제목은 `clamp(30px,4.822vw,76.9px)` + `white-space:nowrap`으로 **한 줄 유지**(390px 이하에서만 줄바꿈 허용).
  - 오른쪽 대표 이미지: `border-radius:26px`, `max-width:660px`, WebP base64 내장.
- **도입 질문 패턴**: 상황 카드로 맥락을 주고, 바로 아래 **「생각해 보기 · 정답 확인」 토글 버튼**으로 학생이 30초 생각한 뒤 교사가 한 번 눌러 답을 펼칩니다. 답을 처음부터 노출하지 마세요.
- **PART 간지**: 큰 번호 + 한 줄 핵심 + 그 파트의 키워드 태그 3개. 파트가 바뀔 때 반드시 넣습니다.
- **퀴즈**: 4지선다 1문제, 정답/오답 즉시 색 + 해설 문장 + `다시 풀기`. 한 장에 문제 1개.
- **문체**: 학생에게 말 걸듯 `~해요/~이에요` 존댓말. 한 문장 25자 내외, `word-break:keep-all` 유지.
- **표(`.tbl`) 규칙**: 표는 줄글이 아니라 **표 스타일을 반드시 적용**합니다(헤더 `thead th`는 하늘색 그라데이션·흰 글자, 본문은 줄무늬 행, 첫 열(구분)은 `.tbl tbody td:first-child`로 굵게·옅은 하늘색 배경). **구분 열과 모든 행은 세로 가운데 정렬(`vertical-align:middle`)**을 적용하고, 첫 열은 왼쪽 정렬, 나머지 데이터 칸은 가운데 정렬합니다. 표 CSS 블록은 `.tbl`이 들어간 차시의 `<style>` 끝에 둡니다.

### 4.3 프레임 규격 — 복붙용 마크업

**(1) 문서 머리 — PIN 게이트 + 검색 제외** (`class/lessons/` 안의 모든 슬라이드 공통. `magnetic_field_current_v2_slides.html`과 동일하게 둘 것)

```html
<!DOCTYPE html>
<html lang="ko">
<head>
<script data-gate>
/* 업무 탭에서 PIN 인증을 마친 같은 탭에서만 연다. 직접 열면 work.html 로 보낸다. */
(function(){try{if(sessionStorage.getItem('svl_work_unlocked')==='1'&&sessionStorage.getItem('svl_tt_pin'))return;}catch(e){}
var here=location.pathname+location.search+location.hash;
location.replace('../work.html?next='+encodeURIComponent(here));})();
</script>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#EFF9FF">
<meta name="robots" content="noindex,nofollow">
<title>단원명 · 인터랙티브 수업 슬라이드</title>
<link rel="preconnect" href="https://fastly.jsdelivr.net" crossorigin>
<link rel="preload" href="https://fastly.jsdelivr.net/gh/projectnoonnu/noonfonts_two@1.0/SeoulNamsanM.woff" as="font" type="font/woff" crossorigin>
<script src="slide_draw.js" defer></script>
<script src="slide_enhance.js" defer></script>
</head>
```

- PIN 게이트 스크립트에는 **`data-gate` 표시를 꼭 달아 둡니다.** 온라인 배포본에서는 그대로 동작하고, 교사가 내려받는 HTML에서는 이 스크립트만 빼고 저장합니다(4.10).
- 공용 스크립트는 `slide_draw.js`(판서·스포트라이트, 4.9)와 `slide_enhance.js`(순차 등장·스와이프 안전장치·HTML 다운로드, 4.10) **두 줄 모두** 넣습니다. 하나라도 빠지면 단계 등장이나 다운로드 버튼이 사라집니다.

**(2) 상단 바** — 좌측 `← 수업` 캡슐 + 브랜드(단원명·차시), 우측 3버튼(효과음·전체 보기·전체 화면). 화살표는 **아래 패스 그대로**.

```html
<header class="topbar">
  <div class="left">
    <a class="back" id="btnLessons" href="../lessons.html" title="수업 자료실로 돌아가기" aria-label="수업 자료실로 돌아가기">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H6"/><path d="m11 18-6-6 6-6"/></svg>
      <span class="blbl">수업</span>
    </a>
    <div class="brand">
      <span class="mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="#0284C7" stroke-width="1.8" stroke-linecap="round"><path d="M4 12c0-4 3-6 3-6s3 2 3 6-3 6-3 6"/><path d="M10 12c0-4 3-6 3-6s3 2 3 6-3 6-3 6"/><path d="M16 12c0-3 1.6-4.6 2.6-4.6"/></svg></span>
      <span class="name">단원 제목</span>
      <span class="tag">차시</span>
    </div>
  </div>
  <div class="ctls">
    <button class="iconbtn" id="btnSound" type="button" aria-pressed="true" aria-label="효과음 끄기" title="효과음 켜기/끄기">
      <svg class="on" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3L12 5v14l-5-4.5H4z"/><path d="M16 8.6a4.6 4.6 0 0 1 0 6.8"/><path d="M18.6 6a8 8 0 0 1 0 12"/></svg>
      <svg class="off" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3L12 5v14l-5-4.5H4z"/><path d="m16.5 9.5 5 5m0-5-5 5"/></svg>
    </button>
    <button class="iconbtn" id="btnOverview" type="button" aria-label="전체 보기" title="전체 보기">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>
    </button>
    <button class="iconbtn" id="btnFull" type="button" aria-label="전체 화면" title="전체 화면">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/></svg>
    </button>
  </div>
</header>
```

- `.iconbtn{width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:rgba(255,255,255,.92);box-shadow:var(--shadow-sm)}` (560px 이하 40px).
- **효과음은 Web Audio API 2음 차임**: `OscillatorNode` 사인파, 이동 시 `1046.5Hz → 1568Hz`(0.05s 간격, gain 0.035), 첫 장은 `880Hz` 1음. on/off는 `localStorage['svl_slide_sound']`에 저장.

**(3) 하단 바** — 진행률 + **화살표만 있는 원형 버튼 2개**(`←` / `→`). 버튼에는 **글자(이전·다음)를 넣지 않고** `aria-label`로만 이름을 붙입니다. 화살표는 상단 `← 수업`과 **같은 패스**(`M19 12H6` + `m11 18-6-6 6-6`), 오른쪽은 그 거울상(`M5 12h13` + `m13 6 6 6-6 6`). 모두 `stroke-width="2"`, `stroke-linecap/linejoin:round`, 17px.

```html
<footer class="bottombar">
  <div class="idx">
    <span class="cur" id="idxCur">01</span>
    <span class="tot" id="idxTot">/ 16</span>
    <span class="sep">·</span>
    <span class="sect" id="idxSect">표지</span>
  </div>
  <div class="bar" role="progressbar" aria-label="진행률" aria-valuemin="1" aria-valuemax="16" aria-valuenow="1" id="bar"><i id="barFill"></i></div>
  <div class="nav">
    <button class="navbtn" id="btnPrev" type="button" aria-label="이전 장" disabled>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H6"/><path d="m11 18-6-6 6-6"/></svg>
    </button>
    <button class="navbtn primary" id="btnNext" type="button" aria-label="다음 장">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg>
    </button>
  </div>
</footer>
```

- 진행률 바: 트랙 `rgba(3,105,161,.16)`, 채움 `linear-gradient(90deg,#38BDF8,#0277B8)`, `width = (i+1)/n*100 + '%'`, `transition:width .5s var(--ease)`. 첫 장은 `이전` 비활성, 마지막 장은 `다음` 비활성.
- **새 차시·새 템플릿도 동일**: 하단 `이전/다음`에 글자가 들어가면 안 됩니다. 새 차시를 만들 때 `<span class="txt">이전</span>`·`<span class="txt">다음</span>`을 넣지 말고 화살표 아이콘만 두세요(별과 우주 차시에서 빠졌던 규칙).
- **모든 화면 공통**: `이전/다음`은 글자 없이 46px 원형 화살표 버튼만 씁니다(`.navbtn{padding:0;width:46px;height:46px}`, `.navbtn .txt{display:none}`). 560px 이하에서는 `.sect`도 숨김.

**(4) 전체 보기 모달 + 토스트** — `#overview`(4열 썸네일, 현재 장 강조, `Esc` 닫기), `#toast`(`aria-live="polite"`, 1.8초). 마크업은 기준 슬라이드(`magnetic_field_current_v2_slides.html`) 하단부를 그대로 복사합니다.

**(5) 슬라이드 컨테이너** — 각 장은 `<section class="slide" data-title="표지" data-sub="부제">`. `data-title`은 하단 바·전체 보기 카드·진행률 `aria-valuetext`에 그대로 쓰이므로 **짧은 명사형**으로 씁니다.

### 4.4 장 유형별 패턴 (복붙용)

**(a) 표지**

```html
<section class="slide cover active" data-title="표지" data-sub="단원 제목">
  <div class="wrap">
    <div class="cover-grid">
      <div class="cover-copy">
        <p class="badge" data-step>단원 · 학교급/학년</p>
        <h1 class="cover-title" data-step>대단원 <span class="grad">제목</span></h1>
        <p class="cover-lead" data-step>이 단원을 여는 도입 질문 한 문장?</p>
        <p class="cover-hint" data-step><kbd>←</kbd><kbd>→</kbd> 키 또는 화면을 눌러 넘겨요</p>
      </div>
      <div class="cover-art" data-step>
        <img src="data:image/webp;base64,…" alt="단원 대표 이미지 설명" width="860" height="573">
      </div>
    </div>
  </div>
</section>
```

**(b) 도입 질문 + 정답 확인 토글** (클릭이 슬라이드 넘김으로 새지 않게 `stopPropagation` 필수)

```html
<div class="card askcard" data-step>
  <button class="askbtn" id="btnAnswer" type="button" aria-expanded="false" aria-controls="answerPanel">
    <span class="askicon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1v.6h5v-.6c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3Z"/><path d="M9.8 19.6h4.4M10.6 21.4h2.8"/></svg></span>
    <span class="asklabel">생각해 보기 · 정답 확인</span>
    <span class="askhint">30초만 생각한 뒤 눌러 보세요</span>
    <svg class="askchev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>
  <div class="answer" id="answerPanel"><div class="answer-in"><p>정답 설명…</p></div></div>
</div>
```

```css
.answer{display:grid;grid-template-rows:0fr;transition:grid-template-rows .45s var(--ease)}
.answer.open{grid-template-rows:1fr}
.answer-in{overflow:hidden}
.askbtn[aria-expanded="true"] .askchev{transform:rotate(180deg)}
```

```js
btnAnswer.addEventListener('click', function (e) {
  e.stopPropagation();                                     /* 슬라이드 넘김 차단 */
  setAnswer(btnAnswer.getAttribute('aria-expanded') !== 'true');
});
answerPanel.addEventListener('click', function (e) { e.stopPropagation(); });
/* 다른 장으로 넘어가면 접어서 다음 반에서 다시 생각할 수 있게 한다 */
if (slides[i] !== answerSlide) setAnswer(false);
```

**(c) PART 간지**

```html
<div class="wrap section-slide">
  <p class="section-kicker" data-step>PART 01</p>
  <div class="section-num" data-step>01</div>
  <h2 class="section-title" data-step>파트 제목</h2>
  <p class="section-key" data-step>이 파트에서 짚고 갈 한 줄</p>
  <p class="section-tags" data-step><span>키워드1</span><span>키워드2</span><span>키워드3</span></p>
</div>
```

**(d) 개념 좌우 분할** — `.split`(텍스트 좌) / `.split.rev`(사진 좌). 텍스트 카드는 `.card.txtcard`, 사진은 `.card.photocard`(4.5) — 정의 1문장 + 대비쌍(`.pairs` + `.pk`) + 핵심 상자(`.keybox`)까지가 한 장의 상한입니다.

**(e) 탐구 단계** — `.steps`에 3단계 카드(`.step` + 번호 `.sn`), 아래 `.keybox`(관찰 결과)·`.tipbox`(안전·주의). 단계는 **행동 동사로 시작**("장치 연결", "조건 바꾸기", "기록하기").

**(f) 비교(A vs B)** — 실제 사진 2장을 나란히 두고, **같은 모양의 공통 기준 도식**(힘·선·흐름 등)을 두 사진에 똑같이 겹칩니다. 가운데 `.vsbadge`, 아래 `.keybox`.

**(g) 가상실험 연동** — `labs/`에 해당 단원 실험이 있으면 **자체 간이 시뮬을 만들지 말고 실제 실험을 iframe으로 직접 연동**합니다.

```html
<div class="labwrap" data-step>
  <div class="labhead">
    <span class="labtag"><span class="dot" aria-hidden="true"></span>실험 이름 <span class="labdim">· 3D 가상실험</span></span>
    <a class="labopen" href="../../labs/<영역>/<단원>/<실험>.html" target="_blank" rel="noopener">
      새 창으로 크게 열기
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v5.4A1.6 1.6 0 0 1 17.4 21H5.6A1.6 1.6 0 0 1 4 19.4V7.6A1.6 1.6 0 0 1 5.6 6H11"/></svg>
    </a>
  </div>
  <div class="labframe">
    <iframe id="labFrame" title="실험 이름 3D 가상실험" data-src="../../labs/<영역>/<단원>/<실험>.html" allow="fullscreen" allowfullscreen></iframe>
    <div class="labmask" id="labMask" aria-hidden="true"><span class="spinner"></span><span>가상실험을 불러오는 중…</span></div>
    <div class="labposter">   <!-- 휴대폰(≤560px)에서만 보이는 대체 화면 -->
      <img src="data:image/webp;base64,…" alt="실험 이름 3D 가상실험 화면" width="640" height="403">
      <p>휴대폰에서는 실험 화면이 좁아요. 새 창으로 열면 화면에 꼭 맞게 쓸 수 있어요.</p>
      <a class="labopen" href="../../labs/<영역>/<단원>/<실험>.html" target="_blank" rel="noopener">가상실험 새 창으로 열기</a>
    </div>
  </div>
  <p class="labhint">실험 화면을 조작해도 슬라이드는 넘어가지 않아요 — 넘기려면 <b>다음</b> 버튼이나 화면 바깥 여백을 누르세요.</p>
</div>
```

```css
.labframe{position:relative;height:clamp(300px,52vh,560px);border-radius:20px;overflow:hidden;border:1px solid var(--line);box-shadow:var(--shadow)}
.labframe iframe{display:block;width:100%;height:100%;border:0}
.labmask{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:11px;pointer-events:none;background:linear-gradient(160deg,#F7FCFF,#E4F3FD);transition:opacity .35s ease}
.labmask.hide{opacity:0}
.labposter{display:none}
@media (max-width:560px){
  .labframe{height:auto;background:#fff}
  .labframe iframe{display:none}
  .labposter{display:flex;flex-direction:column;align-items:center;gap:10px;padding:0 0 14px}
  .labposter img{display:block;width:100%;height:auto}
  .labhead .labopen{display:none}
}
```

```js
/* ① 이 장에 처음 들어올 때 한 번만 로드 ② 로드 후 마스크 제거
   ③ iframe 안의 '⬅ 메인' 버튼이 슬라이드 프레임을 다른 페이지로 데려가지 않게 감춘다 */
function loadLab(){
  if(!labFrame || labFrame.getAttribute('src')) return;
  if (window.matchMedia && window.matchMedia('(max-width:560px)').matches) { labMask.classList.add('hide'); return; }
  var s = labFrame.getAttribute('data-src'); if (s) labFrame.setAttribute('src', s);
}
window.addEventListener('resize', function(){ if (window.innerWidth > 560) loadLab(); });
labFrame.addEventListener('load', function(){
  setTimeout(function(){ labMask.classList.add('hide'); }, 260);
  try {
    var b = labFrame.contentDocument.querySelector('.top-left-bar .back-btn');
    if (b) { b.removeAttribute('href'); b.style.setProperty('display','none','important'); }
  } catch(e){}
});
if (slides[i].querySelector('#labFrame')) loadLab();
```

- iframe 격리: 클릭·터치·휠은 iframe 문서 안에서 처리되어 부모로 전파되지 않습니다. 다만 **화면 넘김 예외 목록에 `.askcard`, `.labwrap`을 추가**해 여백 클릭으로 장이 넘어가지 않게 합니다.
- **휴대폰 대체 화면**: 560px 이하에서는 실험 UI가 뭉개지므로 iframe을 띄우지 않고, **실험 실제 화면을 캡처한 포스터(640px WebP) + `가상실험 새 창으로 열기` 버튼**을 보여 줍니다. 창을 넓힐 때(`resize`) iframe을 불러옵니다.
- `src`는 반드시 `../../labs/...` 상대경로. `labs/`에 해당 단원 실험이 없을 때만 간이 조작 패널(슬라이더)을 만들고, 그때도 `data-step`·`aria` 규칙은 동일하게 적용합니다.

### 4.5 시각 자료 규칙 — 사진 우선, 도형 최소

- **금지**: 실험 기구·자연 현상·장치를 **단순 도형 SVG로 흉내 내는 것**(원과 선으로 그린 기구). 학생이 실물과 연결하지 못합니다.
- **원칙**: 실제 실험 사진이나 실사풍 이미지를 **WebP base64로 HTML 안에 내장**합니다(오프라인 수업 파일 하나로 들고 다니기 위함).
  - 크기: 폭 **560~640px**, 품질 **q82**, `method=6` (카드 1장당 13~85KB, 덱 전체 300~500KB 유지)
  - Pillow 변환 예:

```python
from PIL import Image
im = Image.open('src.png').convert('RGB').crop((x1, y1, x2, y2))
w = 640; im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
im.save('out.webp', 'WEBP', quality=82, method=6)
```

  - 삽입: `<img src="data:image/webp;base64,…" alt="…" width="640" height="358">` — `width/height`를 꼭 적어 레이아웃 흔들림(CLS)을 막습니다.
- **캡션**: 사진 아래 `.figcap` 한 줄로 "무엇을 보는 사진인지"를 반드시 적습니다(예: `잎 뒷면의 기공이 열려 있어요 — 구조가 눈에 보이는 순간`).
- **오버레이**: 방향·힘·흐름을 알려야 할 때만 **얇은 점선(흰 테두리 + `stroke-dasharray`)과 방향 화살표**를 사진 위에 얹습니다. 임의의 화살표·곡선을 덧그려 학생이 그것을 법칙으로 오해하게 하지 마세요. 두 대상을 비교할 때는 **같은 모양의 공통 기준 도식**을 두 사진에 똑같이 겹쳐 "모양이 같다/다르다"가 한눈에 보이게 합니다. 사진만으로 단정할 수 없는 것(방향·극성 등)은 **문장으로** 남깁니다.
- **오버레이 좌표**: 사진과 같은 좌표계의 `<svg viewBox="0 0 W H">`를 `position:absolute;inset:0`으로 겹칩니다. 사진 비율을 바꾸면 오버레이도 함께 바뀌므로 `object-fit`으로 사진을 자르지 마세요.
- **표지·삽화 인셋**: 작은 기구·표본 사진은 `border-radius:50%` + 흰 테두리 3px 원형 인셋(`.compassinset`)으로 얹습니다.

### 4.6 애니메이션 · 인터랙션 · 접근성

```css
/* 단계 등장 — 한 번에 '짠' 나오지 않고, 넘길 때마다 하나씩 */
[data-step]{opacity:0;transform:translate3d(0,14px,0);transition:opacity .45s ease,transform .55s var(--ease)}
[data-step].on{opacity:1;transform:none}
[data-step]:not(.on){pointer-events:none}
@media (prefers-reduced-motion:reduce){
  *{animation:none!important;transition-duration:.01ms!important}
  [data-step]{opacity:1!important;transform:none!important}
}
```

```js
/* 덱의 goto() 안 — 순차 등장은 공용 모듈이 맡는다 */
function reveal(slide) {
  if (window.SVLSteps) { window.SVLSteps.enter(slide); return; }
  $$('[data-step]', slide).forEach(function (el) { el.classList.add('on'); });
}

/* next()/prev() 맨 앞 — 단계가 남아 있으면 장을 넘기지 않는다 */
function next() { if (window.SVLSteps && window.SVLSteps.next()) return; if (idx < slides.length - 1) goto(idx + 1); }
function prev() {
  if (window.SVLSteps && window.SVLSteps.prev()) return;
  if (idx > 0) { if (window.SVLSteps) window.SVLSteps.backward(); goto(idx - 1); }
}
```

- **단계 모델(2026-12-04 찬우님 지시)**: 장에 들어오면 **제목·배지와 첫 내용 상자 하나**만 보이고, 나머지 미니 박스(`.card`·`.step`·`.keybox`·`.rcard` 등)는 **다음(클릭·터치·`→`·`Space`·`PageDown`·다음 버튼) 한 번에 하나씩** 나타납니다. 다 나온 뒤 한 번 더 누르면 다음 장으로 넘어갑니다.
  - 표지(`.cover`)·간지(`.section-slide`)는 그 장의 모든 요소를 처음부터 보여 줍니다.
  - 바깥 상자 안에 `[data-step]`이 또 있으면 **바깥 상자와 함께** 나옵니다(그룹). 로드맵 칩처럼 `.road`·`.tags` 줄에 늘어선 단계는 **한 묶음**으로 펼칩니다.
  - `이전`은 이번 장의 펼친 단계를 하나씩 되돌리고, 더 되돌릴 단계가 없으면 **이전 장으로 이동하며 그 장은 전부 펼친 채로** 들어갑니다. 전체 보기 썸네일·점 이동, `Home`/`End`도 '펼친 채로' 들어갑니다.
  - `prefers-reduced-motion: reduce`에서는 모든 요소를 즉시 보여 줍니다(클릭을 요구하지 않음).
  - `#overview`(전체 보기)는 썸네일 카드이므로 단계와 무관하며, 썸네일로 이동한 장은 전부 펼쳐집니다.
- **장 전환**: `.slide{position:absolute;inset:0;opacity:0;visibility:hidden;transform:translate3d(0,20px,0)}` → `.slide.active{opacity:1;visibility:visible;transform:none}` (0.42s / 0.52s). `goto()`에서 `clearTimeout` 후 30ms 뒤 `reveal()` 호출.
- **이동 수단**(모두 유지, 모두 '단계 → 장' 순서):
  - 빈 곳 클릭 → 다음. 단 `a,button,input,select,textarea,label,.opt,.seg,.askcard,.labwrap`는 제외, 글자 선택 중이면 넘기지 않음.
  - 키보드 `←` `→` `Space` `Home` `End` / `PageUp` `PageDown`. 입력·버튼 포커스 중에는 Space 무시.
  - 스와이프: **오른쪽에서 왼쪽 = 다음, 왼쪽에서 오른쪽 = 이전**. 가로 이동 55px 이상 + 세로의 1.4배 이상일 때만. 스와이프 처리기는 덱에 **하나만** 둡니다(공용 모듈은 스와이프를 새로 붙이지 않음 — 두 개면 한 번에 2장 넘어갑니다).
  - 휠: 한 번에 한 장, 620ms 스로틀, 슬라이드 내부가 스크롤 중이면 양보.
  - **넘김 방해 금지**: `iframe`·입력창·가로 스크롤 영역, 그리고 **판서 모드(`SlideDraw.isOpen()`)가 켜진 동안**에는 터치 스와이프·빈 곳 클릭이 장을 넘기지 않습니다(공용 모듈이 막습니다). 스포트라이트는 화면을 넘길 수 있도록 그대로 둡니다.
- **버튼 상태**: 첫 장에서는 `이전` 비활성. 마지막 장이라도 **펼칠 단계가 남아 있으면 `다음`은 살아 있고**, 모두 펼친 뒤에만 비활성.
- **접근성**: 아이콘 버튼 `aria-label`, 토글 `aria-expanded`, 퀴즈 결과 `aria-live="polite"`, 진행률 `role="progressbar"` + `aria-valuenow`, 포커스 링 `outline:3px solid #8CCBFA`. 다운로드 버튼도 `aria-label="HTML 다운로드"`·`title="HTML 다운로드"`.

### 4.7 완성 전 QA (필수)

1. **4개 화면 전 장 넘침 0**: **1920×1080(교실 대형 모니터 — 세로 넘침 반드시 0)**, 1440×900(프로젝터), 1024×768(태블릿), 390×844(모바일). 각 장에서 `scrollHeight - clientHeight = 0`, `scrollWidth - clientWidth = 0`. 1920에서 세로가 남으면 4.8의 사진·도해 상한(`vh`)을 먼저 조정합니다.
2. **콘솔 오류 0**, 네트워크 4xx/5xx 0 (단, `thumb`/`manifest` 등 기존 예외 제외).
3. **표지**: 한 줄 유지, 쪽수 표기 없음, CTA 버튼 없음, 대표 이미지 디코드 성공(`img.naturalWidth > 0`).
4. **도입 토글**: 클릭 시 정답 카드가 펼쳐지고 **장이 넘어가지 않음**, 다른 장을 갔다 오면 접혀 있음.
5. **사진**: 실제 사진 4종 이상 `naturalWidth>0`, 캡션 존재.
6. **가상실험**: 해당 장 진입 시 iframe `src`가 채워지고 내부 문서 타이틀·`canvas` 로드, 로딩 마스크 사라짐, 콘솔 0.
7. **넘김 4종**: 클릭/키보드/스와이프/버튼 모두 동작, 첫 장 `←` 비활성·마지막 장 `→` 비활성(글자 없이 화살표로 확인).
8. **내용**: 원본 PPT의 핵심 개념·탐구가 빠짐없이 들어갔고, 한 장에 메시지가 2개 남지 않았는가. 장 수가 바뀌면 `class/lessons.html` 카드의 장 수 표기도 함께 고칩니다.
9. **판서·스포트라이트(4.9)**: `D`로 판서가 켜지고 펜·형광펜·화살표·동그라미가 그려지며 지우개·`↩`·`🗑️`가 동작하는가. 장을 넘겼다 돌아오면 그 장 판서가 그대로이고 새 장은 깨끗한가. `S`로 스포트라이트가 켜지고 `Esc`로 꺼지는가. **꺼진 상태**에서 화면 클릭 넘김·`[data-step]`·`iframe` 가상실험 조작이 그대로 되는가.
10. **순차 등장**: 장에 들어갔을 때 모든 미니 박스가 한 번에 나오지 않고(표지·간지 제외), 클릭·`→`·`Space`·`PageDown`·다음 버튼을 누를 때마다 **하나씩** 나타나는가. 다 나온 뒤 한 번 더 누르면 다음 장으로 넘어가는가. `←`로 이전 장에 오면 그 장이 **펼쳐진 채로** 보이는가.
11. **스와이프**: (터치 에뮬레이션) 오른쪽→왼쪽 한 번에 **정확히 1장** 다음, 왼쪽→오른쪽 한 번에 정확히 1장 이전인가(2장 점프 0). `D` 판서 모드·`iframe` 안·가로 스크롤 표 안에서 스와이프해도 장이 넘어가지 않는가.
12. **다운로드(4.10)**: 우측 상단 다운로드 버튼이 **그 덱의 상단 버튼과 같은 형태**인가(v2 18종은 `.iconbtn` 44px·모바일 40px 원형, 기존 6종은 원래 쓰던 `.ctl` 알약). 눌렀을 때 `.html`이 내려받히고, 그 파일을 **`file://`로 열어** ① `work.html` PIN 게이트로 튕기지 않고 ② 순차 등장·판서·효과음이 그대로 동작하며 ③ 콘솔 오류 0인가. 파일 안에 `location.replace('../work.html…')`·`svl-lessons-editor` 호출이 남아 있지 않은가.

```js
/* 넘침 자동 점검 예시 (Playwright evaluate) */
() => Array.from(document.querySelectorAll('.slide')).map((e,i)=>({i,
  v:e.scrollHeight-e.clientHeight, h:e.scrollWidth-e.clientWidth}))
```

### 4.8 교실 대형 모니터 비율 기준 (1920×1080) — 무대 폭 · 글자 · 도해 상한

**왜 바꿨나(2026-12-03 찬우님 지시)**: 무대 폭이 `1180px`이라 1920 교실 모니터에서 화면의 **61%만 쓰고 좌우에 370px씩 여백**이 남았고, 뒷자리에서 글자가 작았습니다. 이제 **무대는 화면의 약 87~93%(좌우 여백 각 약 120px)**를 채우고, 글자·카드·도해도 같은 비율로 키웁니다.

**절대 금지 — `transform: scale()` 확대**: 부모에 `transform:scale()`을 걸어 통째로 키우면 (1) 브라우저가 래스터화해 **글자·SVG 테두리가 뿌옇게** 되고, (2) 레이아웃 좌표는 그대로라 **클릭·스와이프·내부 스크롤 판정이 어긋나며**, (3) `100vh`·`clamp()`가 화면 크기를 잘못 읽습니다. 크기는 반드시 **`max-width` + `clamp(min, vw, max)`**로만 키웁니다(벡터 그대로 선명).

**(1) 무대 폭**

| 선택자 | 이전 | 지금 |
|---|---|---|
| `.wrap` (본문 장) | `max-width:1180px` | `max-width:min(1680px,94vw)` — 1920에서 1680px |
| `.qwrap` (도입 질문 장) | `max-width:980px` | `max-width:min(1380px,88vw)` |
| `.askcard` | `max-width:980px` | `min(1240px,88vw)` |

**(2) 글자 크기 — `clamp()` 규칙 하나만 기억하면 됩니다**

```
새 max  = 기존 max × 1.24          (1920×1080에서의 목표 크기)
새 vw   = (1.12 × 기존 max ÷ 1440) × 100   (= 1440px 화면에서 기존 max의 1.12배)
min     = 기존 min 그대로           (390 모바일은 min이 잡혀 기존과 동일)
```

예: `clamp(25px,3vw,40px)` → `clamp(25px,3.111vw,49.6px)` · `clamp(16px,1.4vw,20px)` → `clamp(16px,1.556vw,24.8px)`.
같은 식을 슬라이드 템플릿의 **모든 `font-size:clamp()`**(본문 CSS 전체, `@media (max-width:1024px)` 이하 모바일 블록은 제외)에 적용한 결과:

| 요소 | 이전 | 지금 |
|---|---|---|
| `h2` | `clamp(25px,3vw,40px)` | `clamp(25px,3.111vw,49.6px)` |
| `h3` | `clamp(17px,1.6vw,22px)` | `clamp(17px,1.711vw,27.3px)` |
| `p` | `clamp(16px,1.4vw,20px)` | `clamp(16px,1.556vw,24.8px)` |
| `.small`·`.eyebrow` | `clamp(14px,1.18vw,17px)` | `clamp(14px,1.322vw,21.1px)` |
| `.cover-title` | `clamp(30px,4.3vw,62px)` | `clamp(30px,4.822vw,76.9px)` |
| `.cover-lead` | `clamp(16px,1.46vw,21px)` | `clamp(16px,1.633vw,26px)` |
| `.qbig` | `clamp(23px,2.9vw,38px)` | `clamp(23px,2.956vw,47.1px)` |
| `.goaltext` | `clamp(17px,1.95vw,27px)` | `clamp(17px,2.1vw,33.5px)` |
| `.rstep` | `clamp(14px,1.18vw,17px)` | `clamp(14px,1.322vw,21.1px)` |
| `.step h3` / `.step p` | `clamp(16px,1.4vw,19px)` / `clamp(14px,1.22vw,17.5px)` | `clamp(16px,1.478vw,23.6px)` / `clamp(14px,1.361vw,21.7px)` |
| `.txtcard p` | `clamp(15.5px,1.4vw,19.5px)` | `clamp(15.5px,1.517vw,24.2px)` |
| `.cmpcard h3`·`h3 .k` | 19~20px / 14px | `clamp(16px,1.556vw,24.8px)` / 16.5px |
| `.ucard p`·`.keybox p`·`.tipbox p` | 18~18.5px 상한 | `clamp(14px,1.4vw,22.3px)`·`clamp(14.5px,1.439vw,22.9px)` |
| `.qtext` / `.qsub` / `.opt .otxt` | 24 / 17 / 19.5 | `clamp(17px,1.867vw,29.8px)` / `clamp(13.5px,1.322vw,21.1px)` / `clamp(15px,1.517vw,24.2px)` |
| 고정 px 캡션(`.cover-hint`·`.rchip`·`.pk`·`.qhead`·`.opt .key`·`.keybox .kn`·`.sumrow .lab` 등) | 13~15px | **×1.18** (15.3~17.7px) |
| 아이콘 박스 `.goalmark` / `.step .sn` / `.uico` | 54 / 38 / 50 | 66 / 46 / 60 |

**(3) 카드·도해 크기**

| 요소 | 이전 | 지금 |
|---|---|---|
| `.rfig svg` (복습 도해) | `max-width:290px` | `370px` |
| `.cmpfig svg` (비교 도해) | `max-width:380px` | `480px` + `max-height:26vh` |
| `.cover-art img` (표지 사진) | `max-width:520px` | `660px` |
| `.rfig.rphoto img` (본문 사진) | `max-width:340px` | `430px` |
| `.figcard svg` | `max-height:44vh` | `max-height:36vh` |

**(4) 사진·도해 세로 상한 — 넘침을 막는 안전장치**

사진은 폭을 따라 커지므로(`width:100%`), 무대가 넓어지면 세로가 화면을 넘습니다. 그래서 **폭 기준 확대와 별개로 높이 상한(`vh`)을 반드시 함께 넣습니다**(아래 블록을 템플릿 CSS 마지막, `/* 반응형 */` 앞에 그대로 복사):

```css
/* ---------- 대형 교실 모니터: 사진·도해 세로 상한 ---------- */
@media (min-width:861px){
  .photocard>img,.figcard>img,.rfig.rphoto img{max-height:38vh;height:auto;width:100%;object-fit:contain}
  .cmpfig>img{max-height:26vh;height:auto;width:100%;object-fit:contain}
  .figcard svg{max-height:36vh}
  .cmpfig svg{max-height:26vh}
  .rfig svg{max-height:25vh}
  .graphstack svg,.graphstack .photocard>img{max-height:27vh}
  .labframe{height:clamp(300px,50vh,540px)}
}
/* 노트북·구형 프로젝터처럼 높이가 낮은 화면: 세로 여유 확보 */
@media (min-width:861px) and (max-height:1000px){
  .slide{padding-top:clamp(6px,1.2vh,12px);padding-bottom:clamp(8px,1.4vh,14px)}
  .wrap{gap:clamp(7px,1.4vh,13px)}
  .photocard>img,.figcard>img,.rfig.rphoto img{max-height:32vh}
  .cmpfig>img{max-height:24vh}
  .figcard svg{max-height:32vh}
  .graphstack svg,.graphstack .photocard>img{max-height:24vh}
  .labframe{height:clamp(250px,45vh,500px)}
}
@media (min-width:861px) and (max-height:820px){
  :root{--top:60px;--bottom:72px}
}
```

- `object-fit:contain`은 세로 상한에 걸린 사진을 찌그러뜨리지 않고 프레임 안에 맞춥니다(양옆에 카드 배경이 남을 수 있음 — 자르지 않는 쪽을 택함).
- `vh` 상한은 **SVG 도해에도 적용**합니다. SVG는 `preserveAspectRatio`가 비율을 지켜 주므로 왜곡이 없습니다.
- 새 슬라이드를 만들 때 상한을 빼면 1920에서 사진 장이 세로로 넘칩니다(과거 5장이 이 이유로 90~240px 넘쳤음).

**(5) 3화면 동시 충족 조건 — 이 4개를 다 재야 완료**

| 화면 | 조건(acceptance) |
|---|---|
| 1920×1080 교실 모니터 | 전 장 `scrollHeight-clientHeight=0`, `scrollWidth-clientWidth=0`, 콘솔 오류 0 |
| 1440×900 노트북·프로젝터 | 넘치는 장은 한 자리(20px 이내)까지만 허용, 가로 넘침 0 |
| 1280×720 구형 프로젝터 | 2026-12-03 이전보다 나빠지지 않을 것(당시에도 밀집 장은 30~260px 스크롤 있었음) |
| 390×844 모바일 | `min` 값이 잡히므로 **기존과 픽셀 단위로 동일**, 가로 넘침 0, 버튼 깨짐 0 |

- 모바일 블록(`@media (max-width:1024px/860px/560px/380px)`)의 값은 **건드리지 않습니다**. 모바일 크기는 `clamp()`의 `min`과 이 블록이 결정합니다.
- 글자가 박스 밖으로 잘렸는지도 확인합니다(`nowrap`·`overflow:hidden` 요소에서 `scrollWidth-clientWidth>2`면 잘림).
- 12개 덱(「전류에 의한 자기장」~「우주 탐사」)에 이 기준을 적용했고, 2026-12-03 실측 결과 1920×1080 전 장 넘침 0입니다.

### 4.9 전자칠판 직접 판서 & 스포트라이트 오버레이 (`slide_draw.js`)

**왜 넣었나(2026-12-04 찬우님 지시)**: 교실 전자칠판·태블릿에서 슬라이드 **위에 바로 펜으로 쓰고**, 설명할 때 핵심 개념·그림만 **스포트라이트로 비추고** 싶다는 요청. 슬라이드마다 코드를 복사하지 않도록 **공용 모듈 한 파일**로 만들었습니다.

**(1) 넣는 방법 — `</head>` 앞에 한 줄**

```html
<script src="slide_draw.js" defer></script>
```

- 슬라이드 HTML과 같은 폴더(`class/lessons/`) 기준 상대경로입니다. 외부 라이브러리·CDN·추가 `<style>` 없음(모듈이 CSS를 직접 주입).
- **새 수업 슬라이드를 만들 때 이 줄을 반드시 넣습니다.** 빼면 판서·스포트라이트가 아예 없습니다. 기존 24개 덱(v2 18 + 기존 6) 전부에 들어 있습니다.
- `.stage` > `.slide.active` 구조만 알면 되므로 **마크업·클래스명을 바꾸지 않아도** 동작합니다. 다만 이 두 가지(`.stage`, `.slide.active`)는 이름을 바꾸지 마세요.

**(2) 기능 · 단축키**

| 모드 | 켜기 | 끄기 | 하는 일 |
|---|---|---|---|
| 판서 | 오른쪽 **✏️ 판서** 버튼 · `D` | `Esc` · 막대의 ✕ · `D` | 무대 위에 직접 필기. 마우스·전자칠판 터치·스타일러스를 `PointerEvent`로 모두 처리 |
| 스포트라이트 | 오른쪽 **🔦 집중** 버튼 · `S` | `Esc` · `S` · 버튼 재클릭 | 화면을 `rgba(15,23,42,.74)`로 덮고 포인터를 따라 밝은 원(작게/보통/크게) |

- 판서 막대 구성(왼쪽부터): **펜 · 형광펜(반투명 굵은 선) · 화살표(드래그 직선+화살촉) · 동그라미(드래그 타원) · 지우개(획 단위 삭제)** → **색 5종**(빨강 `#EF4444` · 노랑 `#FACC15` · 파랑 `#2563EB` · 초록 `#22C55E` · 검정 `#111827`) → **굵기 3단** → **↩ 실행 취소(`Ctrl+Z`)** · **🗑️ 이 장 모두 지우기** · **✕ 끝내기**.
- **장별 필기 분리**: 장마다 판서를 따로 보관합니다(`data-se-id` 기준). 장을 넘기면 새 장은 깨끗하고, 돌아오면 그 장의 판서가 그대로 다시 나타납니다.
- **필기는 장의 내용 좌표로 저장**합니다. 장 안을 스크롤해도 판서가 내용을 따라가고, 창 크기가 바뀌면 위치만 다시 계산됩니다.
- **기본은 꺼져 있음**: 캔버스가 `pointer-events:none` 이라 화면 클릭 넘김 · `[data-step]` 등장 · `iframe` 가상실험 조작 · 스와이프 · 키보드 넘김에 간섭하지 않습니다. 캔버스는 **무대(`.stage`) 영역에만** 깔려서 판서 중에도 위/아래 바 버튼은 그대로 눌립니다.
- 스포트라이트도 `pointer-events:none` 이라 켠 채로 `이전`/`다음`으로 장을 넘길 수 있습니다.

**(3) 자리 — 기존 UI와 겹치지 않게 (고정)**

| 요소 | 자리 | 이유 |
|---|---|---|
| ✏️/🔦 도크 | 오른쪽 가장자리 **세로 가운데** | 위쪽 `← 수업`·효과음·전체 보기·전체 화면, 아래쪽 `01 / 16`·진행률·`이전`/`다음`을 모두 비켜 감 |
| 판서 막대 | **하단 바 바로 위** 가운데(`bottom: 하단 바 높이 + 12px`) | 하단 바의 페이지 번호·`이전`/`다음`을 가리지 않음 |
| 안내 토스트 | 상단 바 바로 아래 | 3초 뒤 사라짐 |

- **1920×1080 · 1440×900 · 390×844** 모두에서 화면을 넘지 않습니다. 390 모바일은 도크 44px·도구 38px로 줄고 글자 라벨을 숨겨 막대가 두 줄로 접힙니다.
- 도크·막대의 위치를 CSS로 옮기지 마세요. 위/아래 바 높이는 모듈이 `ResizeObserver`로 따라갑니다.

**(4) 손대지 말 것**

- 이 기능은 **`class/lessons/slide_draw.js` 한 파일**만 고칩니다. 슬라이드마다 CSS·JS를 복사해 넣지 마세요(그 순간 24개 덱이 갈라집니다).
- 캔버스를 `z-index`로 위/아래 바보다 올리지 마세요(바 버튼이 안 눌립니다).
- 판서·스포트라이트를 **자동으로 켜지게** 만들지 마세요(수업 시작 화면은 항상 깨끗해야 합니다).
- `iframe` 가상실험 **안쪽** 문서에는 넣지 않습니다(모듈이 iframe 안에서는 스스로 꺼집니다). `slide_draw.js`는 슬라이드 HTML에만.
- 다른 스크립트에서 제어할 때는 `window.SlideDraw.open()` · `.close()` · `.toggle()` · `.spotlight(true/false)` · `.undo()` · `.clear()` 를 씁니다.

### 4.10 순차 등장 · 스와이프 · HTML 다운로드 (`slide_enhance.js`)

**왜 넣었나(2026-12-04 찬우님 지시)**: "슬라이드 넘기면 모든 내용이 한 번에 짠! 나오는게 아니라 … 옆으로 버튼을 누르거나 터치를 할 때 넘어가도록", "오른쪽에서 왼쪽으로 터치하면 다음 장, 반대면 이전 장", "오른쪽 상단 메뉴표시와 같은 형태로 다운로드 표시를 넣고 html을 내려받게" — 이 세 가지를 24개 덱 전부에 같은 방식으로 넣었습니다.

**(1) 넣는 방법 — `</head>` 앞에서 `slide_draw.js` 바로 다음 줄**

```html
<script src="slide_draw.js" defer></script>
<script src="slide_enhance.js" defer></script>
```

- 슬라이드 HTML과 같은 폴더 기준 상대경로. 외부 라이브러리 없음(모듈이 CSS를 직접 주입). **새 덱을 만들 때 두 줄 모두 필수**입니다.
- 덱 쪽 연결은 4.6의 `reveal()`·`next()`·`prev()` 세 곳뿐입니다. 그 세 곳이 없으면 모듈은 조용히 아무 일도 하지 않습니다(기존 동작 유지).

**(2) 모듈이 하는 일**

| 기능 | 규칙 |
|---|---|
| 단계 묶음 | 최상위 `[data-step]` 하나 = 한 번. 그 안에 든 `[data-step]`은 함께. `.road`·`.tags` 칩 줄은 한 묶음 |
| 즉시 표시 | 표지(`.cover`)·간지(`.section-slide`) 전체, 앞머리의 `h1~h6`·`.eyebrow`·`.badge`·`.section-*`, 그리고 **첫 내용 상자 1개** |
| 장 진입 | 앞으로 → 즉시 묶음만 / 뒤로·전체보기·`Home`·`End` → 전부 펼침 |
| 버튼 상태 | 첫 장 `이전` 비활성, 마지막 장이라도 숨은 단계가 있으면 `다음` 활성 |
| 스와이프 보호 | 판서 모드·가로 스크롤 영역에서는 터치 시작을 막아 장이 넘어가지 않음(스와이프 자체는 덱의 기존 처리기 하나만 사용) |
| 다운로드 | 상단 바 `.ctls`에 `#btnDownload`(그 덱의 `.iconbtn`, `aria-label="HTML 다운로드"`)를 `전체 화면` 앞에 주입. 기존 6개 덱은 이미 있는 `#btnDownload`(수업 파일 받기) 모달의 최종 버튼을 가로채 같은 파일을 만듦 |

- 덱 쪽에서 직접 제어할 때: `window.SVLSteps.enter(slide)` · `.next()` · `.prev()` · `.backward()` · `.showAll()` · `.sync()`. 다운로드는 `window.SVLEnhance.download()`.

**(3) 다운로드 파일 만드는 법 — PIN 게이트는 온라인에만**

1. `document.documentElement`를 복제합니다.
2. **뺴는 것**: `script[data-gate]`(PIN 게이트), 본문에 `svl-lessons-editor`가 든 교사용 편집 스크립트, `[data-se-ui]`·`style[data-se-style]`·`.se-note`, 열린 모달·토스트.
3. **정리하는 것**: 첫 장만 `.active`, 열린 모달 닫기, 썸네일·점 비우기, 학생이 쓴 `input.fill`·`textarea.write` 값은 그대로 넣기, `[data-step]`은 일단 전부 `on`(모듈이 없어도 내용이 보이게).
4. **인라인**: `slide_draw.js`·`slide_enhance.js`를 `fetch`해 `<script>` 본문으로 넣습니다(`data-inlined` 표시). 실패하면 상대경로를 그대로 둡니다.
5. `data-file`(없으면 파일명)으로 `Blob` 다운로드. 받은 파일은 **인터넷 없이 `file://`로 열려도** 단계·판서·효과음이 동작합니다(웹폰트만 CDN이라 오프라인이면 시스템 글꼴로 대체).

- **다운로드본에는 PIN 게이트를 넣지 않습니다.** 교사 PC로 가져가 더블클릭해 바로 여는 것이 목적이기 때문입니다. 대신 원본 페이지는 지금처럼 업무 탭 PIN을 거쳐야 열립니다. 게이트를 되살리는 코드를 다운로드본에 넣지 마세요.
- 다운로드 파일에는 학생이 화면에 적던 답이 들어갑니다(개인 기기에서 받는 경우). 학생 이름·번호 같은 개인정보를 새로 넣지는 않습니다.

---

## 5. 교실도구 · 업무 탭 (`class/`, `work.html`)

- **교실도구 탭 구분**:
  - **교실**: 자리 배치, 추첨기, 모둠 편성, 모래시계, 실시간 공유 보드, 지금 우리 반은, 실시간 QR 퀴즈, 고민 구름, 칭찬 반딧불이, 1분 백지 복습, 그림 비밀번호 쪽지함
  - **과학**: 탐구학습지, 실험 보고서, 3D 뷰어, 안전 대처, 단위 오차, 멀티 스톱워치, 제스처 실험실, 착시현상, 과학 용어 빙고
- **업무 탭 (`work.html`)**: 지정된 교사용 PIN으로 들어가며, 첫 번째 카드는 「📚 수업 자료실」.
- **시간표·학교 도구 (`school_today.html`, `our_class.html`, `timetable_swap.html`)**:
  - 문산중(`61208`)과 대곡중(`94305`)의 **교체 로직은 별개 엔진으로 분리** 유지 (대곡중은 1·7교시 회피, 동아리·스포츠·보건·한문 제외 등 별도 규칙).
  - 컴시간 빈 응답 4겹 방어 및 실명 비노출 규칙 유지.

---

## 6. 협업 및 검증 체크리스트

- 현재 `CHANEWW/chaneww.github.io`는 **찬우님(직접/Claude Code)** 과 **피클(블루젤리 · 레드젤리 · 구름젤리 · 찰떡젤리)** 이 함께 수정합니다.
- 여러 파일을 한 번에 고치기 전에 **기준 파일 1개에서 레이아웃·폰트를 먼저 확정**한 뒤 확장하세요.
- 수정 후 반드시 확인:
  1. `SeoulNamsanM.woff` 외 404 나는 폰트 URL이 없는가?
  2. 교실 모니터(1920×1080) · PC(1440×900) · 모바일(390×844)에서 겹침·잘림·가로 넘침이 없는가? (4.8 기준)
  3. 콘솔 JS 오류 및 네트워크 4xx/5xx가 0건인가?
  4. 요청받지 않은 기존 기능이나 타인의 파일 구조를 임의로 훼손하지 않았는가?
- **블루젤리 작업 중 표시된 파일은 건드리지 마세요**(3차 생명과학 7종 등). 수정 전 `git status`로 확인합니다.
