# 수업 슬라이드 편집 저장 Worker — 배포 안내 (svl-lessons-editor)

`class/lessons/slide_editor.js` 의 서버 저장소입니다.
교사가 집에서 고친 슬라이드를 저장해 두면, 교실 PC에서 슬라이드를 열 때 최신본을 자동으로 받아 갑니다.

> **현재 상태 (2026-11-30 배포 완료)**
> - Worker `svl-lessons-editor` 가 배포되어 있습니다. `?ping=1` · `?auth=1`(`X-Pin` 헤더) 응답 확인.
> - KV 네임스페이스 `svl-lessons-editor` (`cd6394ae417c4d518b8b46946699c452`) 가 `LESSONS` 로 바인딩되어 있습니다.
> - `PIN_CODE` 시크릿과 `ALLOW_ORIGIN`(chaneww.github.io + localhost) 이 설정되어 있습니다.
> - 아래 1~5단계는 다시 만들 때 참고용입니다.

- Worker 이름: `svl-lessons-editor`
- 주소: `https://svl-lessons-editor.lovesyat.workers.dev`
- 소스: `docs/lessons_editor_worker.js`
- 저장소: Workers KV 네임스페이스 하나(바인딩 이름 `LESSONS`)

## 1. KV 네임스페이스 만들기

Cloudflare 대시보드 → **Storage & databases → KV → Create instance**
이름 예: `svl-lessons-editor` → 만들고 **Namespace ID** 를 복사합니다.

## 2. Worker 만들기

**Compute (Workers & Pages) → Create → Worker** → 이름 `svl-lessons-editor` → Deploy.
만들어진 Worker 의 **Edit code**(Quick Edit)에서 기본 코드를 지우고
`docs/lessons_editor_worker.js` 전체를 붙여넣고 **Deploy**.

## 3. 바인딩·환경 변수

Worker → **Settings → Bindings**

| 종류 | 이름 | 값 |
|---|---|---|
| KV namespace | `LESSONS` | 1단계에서 만든 네임스페이스 |
| Secret (선택) | `PIN_CODE` | 업무 탭과 같은 PIN — 값은 문서에 적지 않고 대시보드에서 직접 넣습니다 |
| Text (선택) | `ALLOW_ORIGIN` | `https://chaneww.github.io` (기본값과 같음) |

`PIN_CODE` 를 넣지 않으면 저장(PUT)이 503 으로 막힙니다(읽기는 공개).
PIN 값은 이 저장소에 적지 않습니다. 배포할 때 Cloudflare 대시보드에서 직접 넣으세요.

## 4. 확인

```bash
curl https://svl-lessons-editor.lovesyat.workers.dev/?ping=1
# {"ok":true,"service":"svl-lessons-editor","version":"1.0.0"}

curl -H "X-Pin: $SVL_PIN" 'https://svl-lessons-editor.lovesyat.workers.dev/?auth=1'
# {"ok":true,...}

curl 'https://svl-lessons-editor.lovesyat.workers.dev/?deck=milky_way'
# {"ok":true,"rev":0,"ts":0,"data":null}
```

## 5. wrangler 로 배포하는 경우

```toml
name = "svl-lessons-editor"
main = "docs/lessons_editor_worker.js"
compatibility_date = "2026-11-01"

[[kv_namespaces]]
binding = "LESSONS"
id = "<Namespace ID>"

[vars]
ALLOW_ORIGIN = "https://chaneww.github.io"
# PIN_CODE 는 secret 으로:  npx wrangler secret put PIN_CODE
```

```bash
npx wrangler deploy
```

## 6. 무엇이 저장되나

`{ v, rev, order, hidden, custom, slides, items, blocks, blockOrder }` — 슬라이드 글자·크기·색,
장 순서·숨김·복제본, 블록 위치 오프셋. 학생 이름·성적·비밀번호 같은 개인정보는 담기지 않습니다.
이전본은 `bak:<deck>:<rev>` 로 최근 8개까지 보관됩니다(`?deck=<이름>&versions=1` 로 목록, `&rev=` 로 복구).

## 7. 이전본 복구 예시

```bash
curl 'https://svl-lessons-editor.lovesyat.workers.dev/?deck=resistor_connection&versions=1'
curl 'https://svl-lessons-editor.lovesyat.workers.dev/?deck=resistor_connection&rev=1764...'
```
