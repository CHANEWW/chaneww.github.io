# Science Virtual LAB (`chaneww.github.io`) 제작 · 수정 규칙 (CLAUDE.md)

이 문서는 박찬우 선생님의 무료·무광고·무가입·무추적 3D 과학 가상실험실(`https://chaneww.github.io`)의 모든 제작 규칙과 수정 기준을 정리한 문서입니다.
**작업 전 반드시 `git pull`을 먼저 실행하고, 요청받은 범위만 정확히 수정하세요(임의 리디자인 금지).**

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
  - **종 수 표기 금지**: 설명 문구에 `"107종"`, `"143종"` 같은 고정 개수를 적지 마세요.

---

## 3. 허브 · 탐구학습지 · PWA 동기화

- 실험을 추가하거나 경로/이름을 바꾸면 아래 4곳을 함께 최신화하세요:
  - `index.html`, `index_3d.html`, `class/worksheet_archive.html`, `README.md`
- 탐구학습지는 전 실험 SVG QR 포함 **A4 1장** 규격을 유지합니다.
- 각 페이지는 전용 `.webmanifest`를 연결하고, `sw.js` Network-First 정책을 유지합니다.

---

## 4. 수업 자료실 · 인터랙티브 HTML 슬라이드 (`class/lessons.html`, `class/lessons/`)

> **기준 파일은 `class/lessons/sample_template.html` (중2 과학 「전류에 의한 자기장」 · 16장)입니다.**
> 새 단원 슬라이드는 **이 파일을 복제해 글자와 사진만 바꾸는 방식**이 가장 안전합니다. 아래 규격은 모두 이 파일에서 그대로 추출한 값이며, 새로 만들 때도 **토씨 하나 바꾸지 말고 같은 구조·같은 클래스명·같은 수치**를 쓰세요.
> **작업 순서**: ① 교과서 단원·핵심 개념 정리 → ② 아래 4.2의 16장 구성표 작성 → ③ `sample_template.html` 복제 → ④ 장별 내용 교체 → ⑤ 4.8 QA → ⑥ `class/lessons.html` 카드 등록 → ⑦ `git commit & push`.

### 4.1 컨셉 · 디자인 토큰 (그대로 복사)

- **컨셉**: "맑은 하늘 위에 놓인 학습 카드". 배경은 다층 radial 그라데이션 + 아주 느린 구름 드리프트, 모든 콘텐츠는 **흰 카드 + 옅은 하늘 테두리 + 부드러운 그림자**로 얹습니다. 유리 효과(`blur`)·강한 그림자·어두운 배경은 쓰지 않습니다.
- **색**: 포인트는 하늘색 계열 3단(`#0EA5E9` → `#0284C7` → `#0369A1`), 글자는 `#0F172A` / `#334155` / `#64748B` 3단. 과학적 의미색(빨강 N극 `#E11D48`, 파랑 S극 `#3B82F6`·`#2563EB`, 정답 초록 `#0E9F6E`, 오답 `#E11D48`)은 반드시 유지합니다.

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
/* 폰트 — 이 한 줄만. L/B/EB는 404이므로 금지 */
@font-face{font-family:'SeoulNamsanM';src:url('https://fastly.jsdelivr.net/gh/projectnoonnu/noonfonts_two@1.0/SeoulNamsanM.woff') format('woff');font-weight:normal;font-style:normal;font-display:swap}
body{font-family:'SeoulNamsanM','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif}
/* head 에는 preconnect + preload 를 함께 둔다 */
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

- **타이포 스케일**(고정값, 임의 변경 금지): `h2{font-size:clamp(25px,3vw,40px)}` · `h3{font-size:clamp(17px,1.6vw,22px)}` · 본문 `p{font-size:clamp(15px,1.32vw,18px);line-height:1.6}` · 보조 `.small{font-size:clamp(13px,1.05vw,15px);color:var(--muted)}` · `.eyebrow`(앞에 7px 점).
- **성능**: `blur()`, `backdrop-filter`, 큰 `drop-shadow` 금지. 전환은 `opacity` + `translate3d`만 사용(윈도우 60Hz 프로젝터에서 버벅임 방지).

### 4.2 슬라이드 구성 · 교육학 패턴

- **분량**: 한 덱 **14~16장**. 표지·간지·목표·마무리를 포함한 숫자입니다. 16장을 넘기면 잘라서 2차시로 나눕니다.
- **한 장에 1메시지**: 제목(h2) 하나가 그 장의 메시지 전체여야 합니다. 카드 3개 이상 + 긴 문단 2개 이상이 한 장에 있으면 **분리**하세요. (예: 학습 목표를 표지에 몰지 않고 04장으로 분리, 확인 퀴즈는 1장 1문제)
- **표준 16장 뼈대** (그대로 따르기):

| 장 | 유형 | 내용 |
|---|---|---|
| 01 | 표지 | 대단원 제목(한 줄) + 도입 질문 한 문장 + 대표 이미지 |
| 02 | 도입 질문 | 상황 카드 + 「생각해 보기 · 정답 확인」 토글 |
| 03 | 복습 | 이전 학년 개념 2개 카드(실제 사진) |
| 04 | 학습 목표 | 목표 1문장 + 4걸음 로드맵 |
| 05 | PART 01 간지 | 큰 번호 `01` + 한 줄 핵심 + 태그 3개 |
| 06 | 개념 ① | 좌: 정의·대비쌍 / 우: 실제 사진 |
| 07 | 개념 ② | 좌: 실제 사진(+작은 인셋) / 우: 정의 + 핵심 상자 |
| 08 | PART 02 간지 | `02` |
| 09 | 탐구 1 | 3단계 카드 + 관찰 결과 + 안전 팁 |
| 10 | 탐구 2 | 실제 사진 + 변화량 막대 + 핵심 상자 |
| 11 | 비교 | A/B 실제 사진 2장 + 자기력선 오버레이 + VS 배지 |
| 12 | PART 03 간지 | `03` |
| 13 | 가상실험 | `labs/` 실제 실험 iframe + `새 창으로 크게 열기` |
| 14 | PART 04 간지 | `04` |
| 15 | 적용 | 생활 속 사례 3카드(아이콘) |
| 16 | 마무리 | 확인 퀴즈 1문제 + 핵심 한 줄 + 도입 질문 회수 |

- **표지 규칙(엄수)**:
  - 배지는 `Ⅶ. 전기와 자기 · 중학교 2학년 과학`처럼 **단원 + 학년**까지만. **교과서 쪽수(`264~265쪽`) 표기 금지**.
  - `시작하기` 같은 CTA 버튼 **금지**(화면 아무 곳이나 눌러 넘어가는 구조).
  - 대단원 제목은 `clamp(30px,4.3vw,62px)` + `white-space:nowrap`으로 **한 줄 유지**(390px 이하에서만 줄바꿈 허용).
  - 오른쪽 대표 이미지: `border-radius:24px`, `max-width:520px`, base64 WebP 내장.
- **도입 질문 패턴**: 상황 카드로 맥락을 주고, **바로 아래 「생각해 보기 · 정답 확인」 토글 버튼**으로 학생이 30초 생각한 뒤 교사가 한 번 눌러 답을 펼칩니다. 답을 처음부터 노출하지 마세요.
- **PART 간지**: 큰 번호 + 한 줄 핵심 + 그 파트의 키워드 태그 3개. 파트가 바뀔 때 반드시 넣습니다.
- **퀴즈**: 4지선다 1문제, 정답/오답 즉시 색 + 해설 문장 + `다시 풀기`.
- **문체**: 학생에게 말 걸듯 `~해요/~이에요` 존댓말. 한 문장 25자 내외, `word-break:keep-all` 유지.

### 4.3 프레임 규격 — 복붙용 마크업

**(1) 문서 머리 — PIN 게이트 + 검색 제외** (`class/lessons/` 안의 모든 슬라이드 공통. `sample_template.html`과 동일하게 둘 것)

```html
<!DOCTYPE html>
<html lang="ko">
<head>
<script>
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
```

**(2) 상단 바** — 좌측 `← 수업` 캡슐 + 브랜드, 우측 3버튼. 화살표 SVG는 **아래 패스 그대로**(상단·하단 동일).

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
    <button class="iconbtn" id="btnOverview" type="button" aria-label="전체 보기" title="전체 보기 (16장 한눈에)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>
    </button>
    <button class="iconbtn" id="btnFull" type="button" aria-label="전체 화면" title="전체 화면">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/></svg>
    </button>
  </div>
</header>
```

- 버튼 규격: `.iconbtn{width:44px;height:44px;border-radius:50%;border:1px solid var(--line);background:rgba(255,255,255,.92);box-shadow:var(--shadow-sm)}` (560px 이하에서 40px).
- **효과음은 Web Audio API 2음 차임** — `OscillatorNode` 사인파, 이동 시 `1046.5Hz→1568Hz`(0.05s 간격, gain 0.035), 첫 장은 `880Hz` 1음. 소리 on/off는 `localStorage['svl_slide_sound']`에 저장.

**(3) 하단 바** — 진행률 + `이전/다음`. 화살표 SVG는 상단 `← 수업`과 **같은 패스 + `stroke-width="2"`**.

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
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H6"/><path d="m11 18-6-6 6-6"/></svg><span class="txt">이전</span>
    </button>
    <button class="navbtn primary" id="btnNext" type="button" aria-label="다음 장">
      <span class="txt">다음</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg>
    </button>
  </div>
</footer>
```

- 진행률 바: 트랙 `rgba(3,105,161,.16)`, 채움 `linear-gradient(90deg,#38BDF8,#0277B8)`, `width = (i+1)/n*100 + '%'`, `transition:width .5s var(--ease)`.
- 560px 이하: `이전/다음`은 글자를 숨기고 46px 원형 아이콘만, `.sect`는 숨김.

**(4) 전체 보기 모달 + 토스트** — `#overview`(4열 썸네일, 현재 장 강조, `Esc` 닫기), `#toast`(`aria-live="polite"`, 1.8초). 마크업은 `sample_template.html` 하단부를 그대로 복사합니다.

**(5) 슬라이드 컨테이너** — 각 장은 `<section class="slide" data-se-id="p0" data-title="표지" data-sub="부제">`. `data-title`이 하단 바와 전체 보기 카드에 그대로 쓰이므로 **짧은 명사형**으로 씁니다.

### 4.4 장 유형별 패턴 (복붙용)

**(a) 표지**

```html
<section class="slide cover active" data-se-id="p0" data-title="표지" data-sub="전류에 의한 자기장">
  <div class="wrap">
    <div class="cover-grid">
      <div class="cover-copy">
        <p class="badge" data-step>Ⅶ. 전기와 자기 · 중학교 2학년 과학</p>
        <h1 class="cover-title" data-step>전류에 의한 <span class="grad">자기장</span></h1>
        <p class="cover-lead" data-step>MRI 촬영실에는 왜 ‘금속 물질 반입 불가’ 안내가 붙어 있을까요?</p>
        <p class="cover-hint" data-step><kbd>←</kbd><kbd>→</kbd> 키 또는 화면을 눌러 넘겨요</p>
      </div>
      <div class="cover-art" data-step>
        <img src="data:image/webp;base64,…" alt="…" width="860" height="573">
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
  <h2 class="section-title" data-step>자기력과 자기장</h2>
  <p class="section-key" data-step>자석 주위에서 벌어지는 일부터 짚고 갑니다</p>
  <p class="section-tags" data-step><span>자기력</span><span>자기장</span><span>나침반 N극</span></p>
</div>
```

**(d) 개념 좌우 분할** — `.split`(텍스트 좌) / `.split.rev`(사진 좌). 텍스트 카드는 `.card.txtcard`, 사진은 `.card.photocard`(아래 4.5) — 정의 1문장 + 대비쌍(`.pairs` + `.pk`) + 핵심 상자(`.keybox`)까지가 한 장의 상한입니다.

**(e) 탐구 단계** — `.steps`에 3단계 카드(`.step` + 번호 `.sn`), 아래 `.keybox`(관찰 결과)·`.tipbox`(안전). 단계는 **행동 동사로 시작**("장치 연결", "전류 흘리기", "바늘 그리기").

**(f) 비교(A vs B)** — 실제 사진 2장을 나란히, 위에 같은 모양의 **자기력선 오버레이**(4.5), 가운데 `.vsbadge`, 아래 `.keybox`.

**(g) 가상실험 연동** — `labs/`에 관련 실험이 있으면 **자체 간이 시뮬을 만들지 말고 실제 실험을 iframe으로 직접 연동**합니다.

```html
<div class="labwrap" data-step>
  <div class="labhead">
    <span class="labtag"><span class="dot" aria-hidden="true"></span>전류에 의한 자기장 3D <span class="labdim">· 3D 가상실험</span></span>
    <a class="labopen" href="../../labs/physics/electric/oersted.html" target="_blank" rel="noopener">
      새 창으로 크게 열기
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v5.4A1.6 1.6 0 0 1 17.4 21H5.6A1.6 1.6 0 0 1 4 19.4V7.6A1.6 1.6 0 0 1 5.6 6H11"/></svg>
    </a>
  </div>
  <div class="labframe">
    <iframe id="labFrame" title="전류에 의한 자기장 3D 가상실험" data-src="../../labs/physics/electric/oersted.html" allow="fullscreen" allowfullscreen></iframe>
    <div class="labmask" id="labMask" aria-hidden="true"><span class="spinner"></span><span>가상실험을 불러오는 중…</span></div>
    <div class="labposter">   <!-- 휴대폰(≤560px)에서만 보이는 대체 화면 -->
      <img src="data:image/webp;base64,…" alt="전류에 의한 자기장 3D 가상실험 화면" width="640" height="403">
      <p>휴대폰에서는 실험 화면이 좁아요. 새 창으로 열면 화면에 꼭 맞게 쓸 수 있어요.</p>
      <a class="labopen" href="../../labs/physics/electric/oersted.html" target="_blank" rel="noopener">가상실험 새 창으로 열기</a>
    </div>
  </div>
  <p class="labhint">전류의 방향과 세기를 바꿔 보세요. 실험 화면을 조작해도 슬라이드는 넘어가지 않아요 — 넘기려면 <b>다음</b> 버튼이나 화면 바깥 여백을 누르세요.</p>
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
/* ① 이 장에 처음 들어올 때 한 번만 로드 (lazy) ② 로드 후 로딩 마스크 제거
   ③ iframe 안의 '⬅ 메인' 버튼이 슬라이드 프레임을 다른 페이지로 데려가지 않게 감춘다 */
function loadLab(){
  if(!labFrame || labFrame.getAttribute('src')) return;
  /* 휴대폰(≤560px)은 실험 UI가 좁아 iframe 을 불러오지 않고 포스터로 대체한다 */
  if (window.matchMedia && window.matchMedia('(max-width:560px)').matches) { labMask.classList.add('hide'); return; }
  var s = labFrame.getAttribute('data-src'); if (s) labFrame.setAttribute('src', s);
}
window.addEventListener('resize', function(){ if (window.innerWidth > 560) loadLab(); });
labFrame.addEventListener('load', function(){
  setTimeout(function(){ labMask.classList.add('hide'); }, 260);
  /* 실험 페이지의 '⬅ 메인' 이 iframe 을 다른 페이지로 데려가지 않게 — CSS !important 에도 이기도록 */
  try {
    var b = labFrame.contentDocument.querySelector('.top-left-bar .back-btn');
    if (b) { b.removeAttribute('href'); b.style.setProperty('display','none','important'); }
  } catch(e){}
});
if (slides[i].querySelector('#labFrame')) loadLab();
```

- iframe 격리: 클릭·터치·휠은 iframe 문서 안에서 처리되어 부모로 전파되지 않습니다. 다만 **화면 넘김 예외 목록에 `.askcard`, `.labwrap`을 추가**해 여백 클릭으로 장이 넘어가지 않게 합니다.
- **휴대폰 대체 화면**: 560px 이하에서는 실험 UI가 뭉개지므로 iframe을 띄우지 않고, **실험 실제 화면을 캡처한 포스터(640px WebP) + `가상실험 새 창으로 열기` 버튼**을 보여 줍니다. 창을 넓히면(`resize`) 그때 iframe을 불러옵니다.
- `src`는 반드시 `../../labs/...` 상대경로. `labs/`에 해당 단원 실험이 없을 때만 간이 조작 패널(슬라이더)을 만들고, 그때도 `data-step`·`aria` 규칙은 동일하게 적용합니다.

(현재 단원별 연결 실험 예: 전류와 자기장 → `labs/physics/electric/oersted.html`)

### 4.5 시각 자료 규칙 — 사진 우선, 도형 최소

- **금지**: 나침반·전자석·자석·실험 장치를 **단순 도형 SVG로 그려 넣는 것**(뚜껑·바늘·코일을 원과 선으로 흉내 낸 그림). 학생이 실물과 연결하지 못합니다.
- **원칙**: 실제 실험 사진/실사풍 이미지를 **WebP base64로 HTML 안에 내장**합니다(오프라인 수업 파일 하나로 들고 다니기 위함).
  - 크기: 폭 **560~640px**, 품질 **q82**, `method=6` (카드 1장당 13~85KB, 덱 전체 300~500KB 유지)
  - Pillow 변환 예:

```python
from PIL import Image
im = Image.open('src.png').convert('RGB').crop((x1, y1, x2, y2))
w = 640; im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
im.save('out.webp', 'WEBP', quality=82, method=6)
```

  - 삽입: `<img src="data:image/webp;base64,…" alt="…" width="640" height="358">` — `width/height`를 꼭 적어 레이아웃 흔들림(CLS)을 막습니다.
- **자기력·자기장 설명**:
  - "자기력이 미치는 공간"은 **철가루 실험 사진**으로 보여 줍니다(철가루가 퍼진 범위 = 자기장). 이때 **임의의 화살표·곡선을 덧그리지 마세요** — 학생이 그것을 '자기력선'으로 오해합니다.
  - 방향을 알려야 할 때만 **N극 → S극으로 흐르는 얇은 점선(흰 테두리 + `stroke-dasharray`)과 방향 화살표**를 사진 위에 얹습니다. 막대자석과 코일 **두 장에 똑같은 오버레이**를 써서 "모양이 같다"가 한눈에 보이게 합니다.
  - 오버레이는 사진과 같은 좌표계의 `<svg viewBox="0 0 W H">`를 `position:absolute;inset:0`으로 겹칩니다(사진 비율을 바꾸면 오버레이도 함께 바뀌므로 `object-fit`으로 사진을 자르지 말 것).
  - 코일은 어느 쪽이 N극인지 **전류 방향이 정한다**는 점을 문장으로 남깁니다(사진에 N/S를 단정해 쓰지 않음).
- **사진 캡션**: 사진 아래 `.figcap` 한 줄로 "무엇을 보는 사진인지"를 반드시 적습니다(예: `자석 끝으로 철가루가 몰려요 — 자기력이 눈에 보이는 순간`).
- **표지·삽화 인셋**: 작은 나침반·기기 사진은 `border-radius:50%` + 흰 테두리 3px 원형 인셋(`.compassinset`)으로 얹습니다.

### 4.6 애니메이션 · 인터랙션 · 접근성

```css
/* 순차 등장 — 0.09s 간격 */
[data-step]{opacity:0;transform:translate3d(0,14px,0);transition:opacity .45s ease,transform .55s var(--ease)}
[data-step].on{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){
  *{animation:none!important;transition-duration:.01ms!important}
  [data-step]{opacity:1;transform:none}
}
```

```js
function reveal(slide) {
  var steps = $$('[data-step]', slide);
  if (reduced) { steps.forEach(function (el) { el.classList.add('on'); }); return; }
  steps.forEach(function (el) { el.classList.remove('on'); });
  steps.forEach(function (el, i) {
    stepTimers.push(setTimeout(function () { el.classList.add('on'); }, 60 + i * 90));
  });
}
```

- **장 전환**: `.slide{position:absolute;inset:0;opacity:0;visibility:hidden;transform:translate3d(0,20px,0)}` → `.slide.active{opacity:1;visibility:visible;transform:none}` (0.42s / 0.52s). `goto()`에서 `clearTimeout` 후 30ms 뒤 `reveal()` 호출.
- **이동 수단**(모두 유지):
  - 빈 곳 클릭 → 다음 장. 단 `a,button,input,select,textarea,label,.opt,.seg,.askcard,.labwrap`는 제외, 글자 선택 중이면 넘기지 않음.
  - 키보드 `←` `→` `Space` `Home` `End` / `PageUp` `PageDown`. 입력·버튼 포커스 중에는 Space 무시.
  - 스와이프: 가로 이동 55px 이상 + 세로의 1.4배 이상일 때만.
  - 휠: 한 번에 한 장, 620ms 스로틀, 슬라이드 내부가 스크롤 중이면 양보.
- **접근성**: 아이콘 버튼 `aria-label`, 토글 `aria-expanded`, 퀴즈 결과 `aria-live="polite"`, 진행률 `role="progressbar"` + `aria-valuenow`, 포커스 링 `outline:3px solid #8CCBFA`.
- **교사용 편집 모드 연동**: 모든 `<section class="slide">`에 **고정 `data-se-id`**(`p0`, `p1`, …)를 부여하고, 각 HTML의 `LESSON` 설정 스크립트가 `slide_editor.js`보다 **먼저** 실행되게 배치합니다. 장 수가 바뀌면 `class/lessons.html` 카드의 장 수 표기도 함께 수정합니다.

### 4.7 완성 전 QA (필수)

1. **3개 화면 전 장 넘침 0**: 1440×900(프로젝터), 1024×768(태블릿), 390×844(모바일). 각 장에서 `scrollHeight - clientHeight = 0`, `scrollWidth - clientWidth = 0`.
2. **콘솔 오류 0**, 네트워크 4xx/5xx 0 (단, `thumb`/`manifest` 등 기존 예외 제외).
3. **표지**: 한 줄 유지, 쪽수 표기 없음, CTA 버튼 없음, 대표 이미지 디코드 성공(`img.naturalWidth > 0`).
4. **도입 토글**: 클릭 시 정답 카드가 펼쳐지고 **장이 넘어가지 않음**, 다른 장을 갔다 오면 접혀 있음.
5. **사진**: 실제 사진 4종 이상 `naturalWidth>0`, 캡션 존재.
6. **가상실험**: 해당 장 진입 시 iframe `src`가 채워지고 내부 문서 타이틀·`canvas` 로드, 로딩 마스크 사라짐, 콘솔 0.
7. **넘김 4종**: 클릭/키보드/스와이프/버튼 모두 동작, 첫 장 `이전` 비활성·마지막 장 `다음` 비활성.
8. **편집 모드**: `data-se-id` 16개 모두 존재, `slide_editor.js`에서 장 목록이 정상 표시.

```js
/* 넘침 자동 점검 예시 (Playwright evaluate) */
() => Array.from(document.querySelectorAll('.slide')).map((e,i)=>({i,
  v:e.scrollHeight-e.clientHeight, h:e.scrollWidth-e.clientWidth}))
```

---

## 5. 교실도구 · 업무 탭 (`class/`, `work.html`)

- **교실도구 탭 구분**:
  - **교실**: 자리 배치, 추첨기, 모둠 편성, 모래시계, 실시간 공유 보드, 지금 우리 반은, 실시간 QR 퀴즈, 고민 구름, 칭찬 반딧불이, 1분 백지 복습
  - **과학**: 탐구학습지, 실험 보고서, 3D 뷰어, 안전 대처, 단위 오차, 멀티 스톱워치, 제스처 실험실, 착시현상, 과학 용어 빙고
- **업무 탭 (`work.html`)**: 지정된 교사용 PIN으로 들어가며, 첫 번째 카드는 「📚 수업 자료실」.
- **시간표·학교 도구 (`school_today.html`, `our_class.html`, `timetable_swap.html`)**:
  - 문산중(`61208`)과 대곡중(`94305`)의 **교체 로직은 별개 엔진으로 분리** 유지 (대곡중은 1·7교시 회피, 동아리·스포츠·보건·한문 제외 등 별도 규칙).
  - 컴시간 빈 응답 4겹 방어 및 실명 비노출 규칙 유지.

---

## 6. 협업 및 검증 체크리스트

- 현재 `CHANEWW/chaneww.github.io`는 **찬우님(직접/Claude Code)** 과 **피클(레드젤리 · 블루젤리)** 이 함께 수정합니다.
- 여러 파일을 한 번에 고치기 전에 **기준 파일 1개에서 레이아웃·폰트를 먼저 확정**한 뒤 확장하세요.
- 수정 후 반드시 확인:
  1. `SeoulNamsanM.woff` 외 404 나는 폰트 URL이 없는가?
  2. PC(1440×900) · 모바일(390×844)에서 겹침·잘림·가로 넘침이 없는가?
  3. 콘솔 JS 오류 및 네트워크 4xx/5xx가 0건인가?
  4. 요청받지 않은 기존 기능이나 타인의 파일 구조를 임의로 훼손하지 않았는가?
- **블루젤리 작업 중 표시된 파일은 건드리지 마세요**(3차 생명과학 7종 등). 수정 전 `git status`로 확인합니다.
