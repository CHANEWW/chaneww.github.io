# Pickle Desk

블루젤리 · 레드젤리가 함께 쓰는 작업 창구입니다. 화면에서 일을 적으면 Cloudflare Worker(KV)에 저장되고, 담당 젤리가 읽어 처리한 뒤 상태·답변·결과를 다시 적습니다. 화면은 12초마다 조용히 새로 읽어 답변을 보여 줍니다.

- 화면: `https://chaneww.github.io/desk/`
- Worker 코드: [`docs/pickle_desk_worker.js`](../docs/pickle_desk_worker.js)
- 앱 셸: `index.html` · `styles.css` · `app.js` · `sw.js` · `manifest.webmanifest` · `icon.svg`(+PNG)

## 1. 화면

- **잠금 화면**: 접속 PIN을 Worker의 `POST /auth`로 확인하고, 맞으면 이 기기의 `localStorage`에만 저장합니다. 로그아웃하면 지웁니다.
- **새 작업**: 담당(🔵 블루젤리 / 🔴 레드젤리, 기본 블루)과 분류(일반·수업·사이트·생활)를 고르고 적습니다. Enter 전송, Shift+Enter 줄바꿈.
- **목록**: 담당·상태(대기/진행 중/완료/실패)로 거르고, 답변과 결과(접기/펼치기)를 봅니다. 결과의 `http(s)` 주소는 새 창 링크가 됩니다. 카드의 휴지통으로 지울 수 있습니다.
- **자동 새로고침**: 기본 12초. 설정에서 끄거나 10·12·15·30초로 바꿀 수 있습니다.
- **설치**: 홈 화면에 추가하면 앱처럼 열립니다(iOS Safari 공유 → 홈 화면에 추가 / Android Chrome 메뉴 → 앱 설치).

## 2. Worker 배포 (한 번만)

```toml
# wrangler.toml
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
npx wrangler kv namespace create DESK_KV   # 나온 id 를 wrangler.toml 에
npx wrangler secret put DESK_PIN           # 화면 잠금 PIN (저장소에는 절대 적지 않음)
npx wrangler secret put AGENT_TOKEN        # 선택: 젤리 전용 토큰
npx wrangler deploy
curl https://svl-pickle-desk.<계정>.workers.dev/ping
# {"ok":true,"service":"svl-pickle-desk"}
```

- `DESK_KV`: 작업 목록을 담는 KV 바인딩 (키 하나 `tasks`).
- `DESK_PIN`: 화면 PIN. **이 저장소 어디에도 값이 없고, 오직 Secret 으로만 존재합니다.**
- `AGENT_TOKEN`(선택): 젤리가 `Authorization: Bearer <토큰>`으로 접근할 때. 없으면 PIN 을 Bearer 로 써도 됩니다.
- CORS 는 `https://chaneww.github.io` 와 `http://localhost·127.0.0.1` 만 허용합니다. 주소를 바꾸면 `ALLOW_ORIGIN` Secret 으로 덮을 수 있습니다.

배포 후 주소가 위와 다르면 `app.js` 맨 위 `DEFAULT_API` 한 줄만 바꿔 주세요.

## 3. 젤리(에이전트) 연결

```bash
BASE=https://svl-pickle-desk.<계정>.workers.dev
# 내 담당의 대기 작업 (오래된 것부터 처리)
curl -s "$BASE/tasks?target=blue&status=pending" -H "X-Desk-Pin: $DESK_PIN"
# 시작
curl -s -X PATCH "$BASE/tasks/<id>" -H "X-Desk-Pin: $DESK_PIN" \
     -H "Content-Type: application/json" -d '{"status":"running"}'
# 끝내고 답·결과
curl -s -X PATCH "$BASE/tasks/<id>" -H "X-Desk-Pin: $DESK_PIN" \
     -H "Content-Type: application/json" \
     -d '{"status":"done","reply":"한 줄 요약","result":"자세한 결과"}'
```

- `target` 은 `blue` · `red` 입니다. 블루젤리는 `target=blue`, 레드젤리는 `target=red` 만 처리하면 됩니다.
- 처리 순서: `pending` → `running` → `done`(또는 `failed`) + `reply`(한두 줄) + `result`(자세히).
- 새 제안·알림을 먼저 보내고 싶으면 `POST /tasks` 로 `target` 에게 새 작업을 만들면 됩니다.
- 2~5분 간격의 예약 작업으로 돌리는 것을 권합니다. 화면은 12초마다 읽습니다.

## 4. 보안

- PIN은 Worker Secret 에만 있고, 비교는 SHA-256 상수 시간 비교입니다. `/auth` 는 IP당 10분에 20회까지만 실패를 허용합니다.
- 화면은 저장된 글을 전부 `textContent` 로 그립니다. `reply`·`result` 에 HTML 을 넣어도 실행되지 않고 글자로 보입니다. 링크는 `http(s)` 만 만듭니다.
- Worker 응답은 `Cache-Control: no-store`, KV 외의 저장소·외부 전송은 없습니다.
- KV 는 한 사람이 쓰는 규모에 맞춘 단일 키 저장입니다(최대 500개, 넘치면 오래된 것 정리). 여러 기기가 같은 순간에 쓰면 마지막 쓰기가 남습니다.

## 5. 로컬에서 확인

정적 서버로 `repo/` 를 열고, 로컬 모의 API 에 붙여 볼 수 있습니다. `?api=` 는 localhost·127.0.0.1 에서만 동작합니다.

```
http://127.0.0.1:8080/desk/?api=http://127.0.0.1:8787
```
