# 과학 용어 빙고 Worker 배포 안내

「과학 용어 빙고」(`class/science_bingo.html`)의 실시간 방 Worker를 배포·갱신하는 순서입니다.
이 문서에는 비밀 값이 없습니다. API 토큰은 배포할 때만 잠깐 만들고 **배포 직후 지웁니다.**

- Worker 코드: `docs/science_bingo_worker.js`
- 기본 주소(화면에 미리 들어 있음): `https://svl-science-bingo.lovesyat.workers.dev`
- 구성: Cloudflare Workers + Durable Objects(SQLite) · WebSocket Hibernation · 방 하나 = Durable Object 하나(`idFromName(6자리 코드)`)

## 1. wrangler.toml

```toml
name = "svl-science-bingo"
main = "science_bingo_worker.js"
compatibility_date = "2026-11-01"

[durable_objects]
bindings = [{ name = "ROOMS", class_name = "ScienceBingoRoom" }]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["ScienceBingoRoom"]

[observability]
enabled = true
```

> `new_sqlite_classes`를 써야 무료 플랜에서 Durable Objects SQLite 저장소가 열립니다.
> `class_name`은 코드의 `export class ScienceBingoRoom`, 바인딩 이름 `ROOMS`는 코드의 `env.ROOMS`와 같아야 합니다.

## 2. 배포

```bash
npm i -D wrangler
npx wrangler deploy
```

### 대시보드 API로 올릴 때 (임시 토큰)

Cloudflare 대시보드 → My Profile → API Tokens → **Create Token** → *Edit Cloudflare Workers* 템플릿.
Account 정책의 Account를 `Lovesyat@gmail.com's Account`로 지정하고, 만들어진 토큰으로:

```bash
# 최초 배포 (마이그레이션 포함)
META='{"main_module":"science_bingo_worker.js","compatibility_date":"2026-11-01",
"bindings":[{"type":"durable_object_namespace","name":"ROOMS","class_name":"ScienceBingoRoom"}],
"migrations":{"new_tag":"v1","new_sqlite_classes":["ScienceBingoRoom"]},
"observability":{"enabled":true}}'

curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-science-bingo" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F "metadata=$META;type=application/json" \
  -F "science_bingo_worker.js=@docs/science_bingo_worker.js;type=application/javascript+module"

# workers.dev 주소 켜기 (한 번만)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-science-bingo/subdomain" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"enabled":true,"previews_enabled":false}'
```

코드만 고쳐 올릴 때는 `metadata`에서 `"migrations"`를 **빼고** 올립니다
(`migration tag precondition failed` 오류 방지). 올린 뒤에는 대시보드에서 토큰을 **즉시 삭제**하고,
`/user/tokens/verify`가 `Invalid API Token`을 돌려주는지 확인합니다.

## 3. 배포 확인

```bash
curl https://svl-science-bingo.lovesyat.workers.dev/health
curl https://svl-science-bingo.lovesyat.workers.dev/room/ABC123/status
```

```json
{"ok":true,"service":"svl-science-bingo","version":1,
 "board":{"size":4,"cells":16,"lines":10},"modes":["call","hint"],"rules":["called","free"],...}
```

`/room/{코드}/status`는 `{opened, terms, players, locked, ended, unit, unitName, rev}`를 돌려줍니다.
학생이 코드를 넣었을 때 "방을 찾을 수 없음 / 잠김 / 닫힘"을 구분하는 데도 씁니다.

## 4. 화면에서 확인

1. `https://chaneww.github.io/class/science_bingo.html` → **선생님으로 열기** → 단원 선택 → PIN(4자리) → **방 열기**.
2. 상단 배지가 **실시간**인지 확인(연습이면 Worker 주소 문제).
3. 다른 기기에서 QR/코드로 학생 2명 입장 → **서로 다른 4×4 판**(각 16칸, 중복 없음)인지 확인.
4. 용어를 4개 이상 불러 학생 판의 한 줄을 완성 → `1 빙고` 배지·초록 줄·순위표가 양쪽에 반영되는지 확인.
5. 힌트 퀴즈 모드 방을 따로 열어 **정답 공개 전에는 칸이 찍히지 않고**, 공개 후 찍히는지 확인.
6. 끝나면 **방 비우기**로 테스트 데이터를 지웁니다.

## 5. 알아 둘 것

- 방 데이터(용어·판·표시)는 마지막 손길에서 **36시간**이 지나면 스스로 비워집니다(`alarm`).
- 교사 PIN은 `SHA-256(PIN + ':' + 방 코드)` 해시로만 저장되고, 화면·저장소 어디에도 평문이 없습니다.
  PIN을 비워 두면 같은 브라우저의 교사 토큰으로만 방을 다시 열 수 있습니다.
- 힌트 모드에서 학생 화면에는 **부른 용어의 번호만** 내려가고 용어 글자는 정답 공개 전까지 비어 있습니다.
- 방 코드는 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` 6자리이고, 열기 전에 `/status`로 이미 쓰인 코드인지 확인합니다.
- Worker가 없거나 닿지 않으면 화면은 **연습 모드**(같은 브라우저의 탭끼리 BroadcastChannel)로 동작합니다.
