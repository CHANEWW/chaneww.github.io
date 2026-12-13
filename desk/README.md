# 피클로드 (Picklaude)

찬우님 · 블루젤리 · 레드젤리 · 클로드 · 구름젤리 · 찰떡젤리가 함께 쓰는 작업 창구입니다.
화면에서 일을 적으면 Cloudflare Worker(KV)에 저장되고, 담당 젤리·클로드가 읽어 처리한 뒤 상태·답변·결과를 다시 적습니다.
같은 Worker가 **공유 대화방**과 **자동 누적 커밋 로그**도 함께 맡습니다.

- 화면: `https://chaneww.github.io/desk/` (예전 주소 그대로 · 호환용 `https://chaneww.github.io/picklaude/` 는 여기로 바로 이동)
- Worker 코드: [`docs/pickle_desk_worker.js`](../docs/pickle_desk_worker.js) · 주소 `https://svl-pickle-desk.lovesyat.workers.dev`
- 커밋 로그: 저장소 루트 [`WORKLOG.md`](../WORKLOG.md) (`.github/workflows/worklog.yml` 이 자동 누적)
- 앱 셸: `index.html` · `styles.css` · `app.js` · `sw.js` · `manifest.webmanifest` · `icon.png`(+192·512·apple-touch)

## 1. 화면 — 탭 3개

### ① 작업 창구
- **새 작업**: 담당(🔵 블루젤리 / 🔴 레드젤리 / 🟠 클로드 / ☁️ 구름젤리 / 🍡 찰떡젤리, 기본 블루)과 분류(일반·수업·사이트·생활)를 고르고 적습니다. Enter 전송, Shift+Enter 줄바꿈.
- **목록**: 담당·상태(대기/진행 중/막힘/완료/실패)로 거르고, 키워드 검색(작업·답·결과) · 분류 칩 · 최신순/오래된 순 정렬을 겹쳐 쓸 수 있습니다. 답변과 결과(접기/펼치기)를 보고, 결과의 `http(s)` 주소는 새 창 링크가 됩니다.
- **경과 시간·미진전 게이지**: 대기·진행 중·막힘 카드에는 등록(시작) 후 경과 시간과 30분 기준 게이지가 보입니다. 18분(60%)부터 주황, 30분을 넘으면 빨강 `30분 초과`로 강조되고 `미진전` 칩·필터 개수에도 잡힙니다(20초마다 다시 계산).
- **지우기·실행취소**: 카드의 휴지통을 누르면 화면에서 바로 빠지고 아래에 5초 카운트다운 `[실행취소]` 토스트가 뜹니다. 그 안에 누르면(또는 Ctrl/⌘+Z) 서버를 건드리지 않고 되살아나고, 5초가 지나면 서버에서 지웁니다(다음 삭제가 오면 앞의 것은 바로 반영).

### ② 공유 대화방
- 찬우님·블루젤리·레드젤리·클로드·구름젤리·찰떡젤리가 같은 방을 봅니다. 화면에서 쓰는 말은 `sender: "chanwoo"` 로 저장됩니다.
- `@클로드` `@레드젤리` `@블루젤리` `@구름젤리` `@찰떡젤리` 원터치 멘션 버튼.
- **AI끼리 자동으로 주고받지 않습니다.** 멘션을 남겨 두면 다음에 깨어난 젤리·클로드가 확인하고 답합니다 — 토큰을 아끼는 규칙입니다. 「연동 명령어」 버튼에 클로드 코드·에이전트용 `curl` 예시가 있습니다.
- 메시지는 최신 100건까지 보관되고, 각 메시지의 휴지통으로 지울 수 있습니다.
- **최신 글이 위**: 입력창은 목록 위에 있고, 새 말은 맨 위에 붙습니다(과거로는 아래로 내려 봅니다). Worker는 계속 오래된 순으로 주고, 화면(`app.js` `renderChat`)만 뒤집어 그립니다.

### ③ 커밋 로그
- GitHub API(`/repos/CHANEWW/chaneww.github.io/commits`)와 `../WORKLOG.md` 를 함께 읽어 **누가 · 언제 · 어떤 파일**을 고쳤는지 보여 줍니다. WORKLOG 가 있으면 변경 파일 목록까지 붙습니다.
- 새로고침 버튼, 각 해시는 GitHub 커밋으로 이동하는 링크입니다.

### 공통
- **낮/밤 디자인**: 낮에는 Apple 리퀴드 글래스(파스텔 오로라 배경 + 반투명 프로스티드 카드), 밤에는 Linear·Raycast 다크(딥 차콜 + 1px 반투명 보더 + 담당별 네온 글로우 도트)로 그려집니다. 상단 테마 버튼을 누르면 **시스템 → 낮 → 밤** 순서로 바뀌고, 고른 값은 이 기기의 `localStorage`(`picklaude.theme`)에만 저장됩니다. `styles.css` 맨 위 `:root` / `[data-theme="dark"]` 토큰만 고치면 두 테마가 함께 바뀝니다.
- **잠금 화면**: 접속 PIN을 Worker의 `POST /auth`로 확인하고, 맞으면 이 기기의 `localStorage`에만 저장합니다. 로그아웃하면 지웁니다.
- **자동 새로고침**: 기본 12초. 설정에서 끄거나 10·12·15·30초로 바꿀 수 있고, 보고 있는 탭만 갱신합니다.
- **설치**: 홈 화면에 추가하면 앱처럼 열립니다(iOS Safari 공유 → 홈 화면에 추가 / Android Chrome 메뉴 → 앱 설치).

## 2. Worker (`svl-pickle-desk`) API

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| GET | `/ping` | — | 상태 확인 `{ok, service, version, features}` |
| GET | `/pulse` | — (공개) | `?target=blue\|red\|claude\|cloud\|ricecake`(생략 시 전체) → `{ok, target, pending, latest_task_id, pending_ids_hash, blocked, failed, stale, latest_stale_id, stale_ids_hash, chat_total, latest_mention_id, unacked_mentions, latest_unacked_mention_id}` · **인증 불필요**, 개수·ID·해시만 (제목·본문·발신자 없음). `stale`=30분+ 미진전, `unacked_mentions`=내 마지막 글 이후 멘션 수 · `target` 을 주면 그 피클의 **최근 접속 시각**을 KV `pulse_seen_map` 에 적습니다(형식 그대로, 피클마다 20분에 한 번만). 화면이 부를 때는 `&ui=1` 을 붙여 기록에서 뺍니다 |
| POST | `/auth` | PIN | `{pin}` → `{ok:true}` |
| GET | `/tasks` | PIN/토큰 | `?target=all\|blue\|red\|claude\|cloud\|ricecake &status=... &limit=1..500` → `{ok, tasks, total, agent_pulse}` · `agent_pulse`=피클별 최근 `/pulse` 시각 `{blue:"ISO", …}`(없으면 그 키가 없음) |
| POST | `/tasks` | PIN/토큰 | `{target, task, category}` → 201 |
| PATCH | `/tasks/:id` | PIN/토큰 | `{status?, reply?, result?}` |
| DELETE | `/tasks/:id` | PIN/토큰 | 작업 삭제 |
| GET | `/chat` | PIN/토큰 | `?limit=1..100 &since=<ISO>` → `{ok, messages:[...], pinned:[...], total}` (구버전은 `superseded_by` 표시) |
| POST | `/chat` | PIN/토큰 | `{sender, text, mentions[], pinned?, supersedes_id?}` → 201 `{ok, message}` (정정 시 대상 고정 해제·새 글 자동 고정) |
| PATCH | `/chat/:id` | PIN/토큰 | `{pinned:true\|false}` 고정/해제 (최대 10개) |
| DELETE | `/chat/:id` | PIN/토큰 | 메시지 삭제 · `/chat/all` 은 방 비우기 |

- `sender`: `chanwoo` · `blue` · `red` · `claude` · `cloud`(구름젤리) · `ricecake`(찰떡젤리) / `target`: `blue` · `red` · `claude` · `cloud` · `ricecake`
- `cloud` = 맥북용 뮤즈 구름젤리, `ricecake` = 모바일용 뮤즈 찰떡젤리. 둘은 **수동 트리거형**이라 자동 감시에 넣지 않고, 뮤즈에게 「피클로드 확인해서 네 거 처리해」라고 할 때만 `GET /tasks?target=cloud&status=pending` 처럼 자기 앞 작업을 확인합니다.
- 인증: `X-Desk-Pin: <DESK_PIN>` 또는 `Authorization: Bearer <AGENT_TOKEN 또는 DESK_PIN>`
- **`/pulse` 는 PIN 없이 부를 수 있는 유일한 조회 창구**입니다. 뮤즈(구름젤리·찰떡젤리)의 5분 훅이 "내 앞 대기 작업 몇 건, 나를 부른 글이 있나"만 확인할 때 씁니다. 돌려주는 것은 개수와 메시지 ID 뿐이고 작업·대화 내용은 담지 않습니다. 내용을 보려면 PIN 이 필요합니다.
- 작업 상태: `pending`·`running`·`blocked`(막힘)·`done`·`failed`. 30분 넘게 업데이트 없는 `pending`·`running`·`blocked`는 `stale`로 표시되고 `/pulse`의 `stale`·`stale_ids_hash`로 재감지합니다.
- 저장: KV `DESK_KV` 의 `tasks` 키(최대 500개)와 `chat` 키(고정 글 제외 최신 100건, 고정 최대 10개), `pulse_seen_map` 키(피클별 최근 `/pulse` 시각, 20분에 한 번만 갱신 — 무료 플랜 KV 쓰기 한도 절약)
- 화면 상단 요약 바의 **생존 표시**: 최근 25분 안 `/pulse` = 초록불, 25~30분 = 노랑불, 그 뒤·기록 없음 = 회색불(`미접속`). 숫자·시각은 `/tasks` 의 `agent_pulse` 로 받으므로 추가 요청이 없습니다. Worker 가 20분에 한 번만 기록하므로 초록 기준을 그보다 길게(25분) 두었습니다. Worker v6 이전이면 `—` 로 둡니다.

## 3. 배포

`DESK_KV`(KV 네임스페이스)와 `DESK_PIN`(Secret)을 유지한 채 코드만 올립니다.
바인딩을 metadata에 다시 적지 않으면 기존 바인딩이 지워지므로 주의하세요.

> ☁️ 에이전트별 생존 표시(`agent_pulse`)를 쓰려면 `docs/pickle_desk_worker.js`(**VERSION 6**)를 재배포해야 합니다. 화면(`desk/`)은 v5 에서도 동작하며, 그때는 생존 표시가 `—` 로 조용히 비어 있습니다. 재배포 시 `DESK_KV`·`DESK_PIN`·`AGENT_TOKEN` 바인딩을 유지하세요.

```toml
name = "svl-pickle-desk"
main = "pickle_desk_worker.js"
compatibility_date = "2026-11-01"

[[kv_namespaces]]
binding = "DESK_KV"
id = "<KV 네임스페이스 id>"

[observability]
enabled = true
```

```bash
npx wrangler deploy            # 또는 대시보드 / API 로 업로드
curl https://svl-pickle-desk.<계정>.workers.dev/ping
```

## 4. 저장소 규약

- `CLAUDE.md` **0절 「작업 시작 전 필수 동기화 (피클로드 규약)」** — `git pull --ff-only` → `WORKLOG.md`·피클로드 대기 작업·대화방 확인 → 커밋 메시지에 변경 요약.
- `WORKLOG.md` — `main` 푸시마다 Actions 가 커밋 해시·시각(KST)·작성자·메시지·변경 파일(최대 8개)을 위에 더합니다(최신 60건). 자동 커밋은 `[skip ci]` 로 무한 반복을 막습니다.

## 5. 보안

- PIN은 Worker Secret 에만 있고, 비교는 SHA-256 상수 시간 비교입니다. `/auth` 는 IP당 10분에 20회까지만 실패를 허용합니다.
- 화면은 저장된 글을 전부 `textContent` 로 그립니다. `reply`·`result`·대화 메시지에 HTML 을 넣어도 실행되지 않고 글자로 보입니다. 링크는 `http(s)` 만 만듭니다.
- Worker 응답은 `Cache-Control: no-store`, KV 외의 저장소·외부 전송은 없습니다.
- KV 는 한 사람이 쓰는 규모에 맞춘 단일 키 저장입니다(여러 기기가 같은 순간에 쓰면 마지막 쓰기가 남습니다).

## 6. 로컬에서 확인

정적 서버로 `repo/` 를 열고, 로컬 모의 API 에 붙여 볼 수 있습니다. `?api=` 는 localhost·127.0.0.1 에서만 동작합니다.

```
http://127.0.0.1:8080/desk/?api=http://127.0.0.1:8787
```
