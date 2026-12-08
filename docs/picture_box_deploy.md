# 「그림 비밀번호 쪽지함」 Worker 배포 안내 (svl-picture-box)

그림 비밀번호 쪽지함(`class/picture_note.html`)의 서버 쪽 Worker입니다. 이 문서에는 비밀 값이 없습니다.

> 2026-12-08에 「사진 → QR 복습 퀴즈」(`class/photo_quiz.html`)를 사이트에서 삭제했습니다.
> 아래 `/quiz/*` 경로와 `quiz:<CODE>` 저장 키는 그때 쓰던 레거시로, 배포본 코드에는 남아 있지만 지금은 어느 화면도 부르지 않으며 쪽지함 동작과 무관합니다.
API 토큰은 배포할 때만 잠깐 만들고 **배포 직후 지웁니다.**

- Worker 코드: `docs/picture_box_worker.js`
- 주소(화면에 이미 들어 있음): `https://svl-picture-box.lovesyat.workers.dev`
- 구성: Cloudflare Workers + Durable Objects(SQLite) + KV · CORS 허용(chaneww.github.io)
- 만든 날: 2026-12-04 (마이그레이션 `v1`, `BoxRoom`)

## 1. 쓰는 곳

| 도구 | 페이지 | Worker 가 하는 일 |
|---|---|---|
| 그림 비밀번호 쪽지함 | `class/picture_note.html` | 학습지 정의(KV) · 그림 비밀번호 확인/등록 · 쪽지 제출 · 제출 현황 |

## 2. 저장 구조 — KV 와 Durable Object 를 나눠 씁니다

- **KV (`BOX_KV`, 네임스페이스 `svl-picture-box-kv`, id `8d0f96fab86342eebbe45a4f8ae690af`)**
  - `room:<CODE>` — 학습지 제목·안내·인원·질문
  - `quiz:<CODE>` — (레거시) 퀴즈 제목·문항·정답·해설
  - 정의는 선생님이 한 번 쓰고 학생 30명이 같이 읽는 자료라 KV가 알맞습니다(30일 뒤 자동 만료).
- **Durable Object (`ROOMS`, 클래스 `BoxRoom`)**
  - `note:<CODE>` — 학생별 그림 비밀번호 해시(SHA-256)·제출 답안
  - `quiz:<CODE>` — (레거시) 응답·점수·문항별 정답 여부
  - KV는 다른 지역에 퍼지는 데 최대 60초가 걸려 「실시간 제출 현황」에 쓰기 어렵습니다.
    그래서 동시에 쓰고 곧바로 읽어야 하는 자료는 방 하나 = DO 하나(SQLite)에 둡니다.

## 3. wrangler.toml

```toml
name = "svl-picture-box"
main = "picture_box_worker.js"
compatibility_date = "2026-11-01"

[[kv_namespaces]]
binding = "BOX_KV"
id = "8d0f96fab86342eebbe45a4f8ae690af"

[durable_objects]
bindings = [{ name = "ROOMS", class_name = "BoxRoom" }]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["BoxRoom"]

[observability]
enabled = true
```

> `new_sqlite_classes`를 써야 무료 플랜에서 Durable Objects SQLite 저장소가 열립니다.
> 코드의 `export class BoxRoom`과 `env.ROOMS` 이름이 위 설정과 같아야 합니다.

## 4. PIN Secret (필수)

PIN 기본값은 코드에 없습니다. `TEACHER_PIN`을 넣지 않으면 `/auth`가 항상 401로 막힙니다.
PIN 값은 저장소에 적지 않습니다(지금 쓰는 교사 PIN 그대로 동작 중).

```bash
npx wrangler secret put TEACHER_PIN
```

선택: `ALLOW_ORIGIN`(기본 `https://chaneww.github.io`).

## 5. 배포

```bash
npx wrangler deploy
```

### 대시보드 API로 올릴 때 (임시 토큰)

Cloudflare 대시보드 → My Profile → API Tokens → **Create Token** → *Edit Cloudflare Workers* 템플릿.
Account 정책의 Account를 `Lovesyat@gmail.com's Account`로 지정하고(Zone 정책은 삭제), 만료는 짧게(7일) 둡니다.

```bash
ACC=<계정 ID>   # dash.cloudflare.com/<ACC>/...

# 1) KV 네임스페이스 (처음 한 번만)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/storage/kv/namespaces" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"title":"svl-picture-box-kv"}'

META='{"main_module":"picture_box_worker.js","compatibility_date":"2026-11-01",
"bindings":[{"type":"kv_namespace","name":"BOX_KV","namespace_id":"8d0f96fab86342eebbe45a4f8ae690af"},
{"type":"durable_object_namespace","name":"ROOMS","class_name":"BoxRoom"}],
"migrations":{"new_tag":"v1","new_sqlite_classes":["BoxRoom"]},
"observability":{"enabled":true}}'

curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-picture-box" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F "metadata=$META;type=application/json" \
  -F "picture_box_worker.js=@docs/picture_box_worker.js;type=application/javascript+module"

# 2) workers.dev 주소 켜기 (한 번만, 안 하면 error code: 1042)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-picture-box/subdomain" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"enabled":true,"previews_enabled":false}'

# 3) PIN Secret
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-picture-box/secrets" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"TEACHER_PIN","text":"<교사 PIN>","type":"secret_text"}'
```

코드만 고쳐 올릴 때는 `metadata`에서 `"migrations"`를 **빼고** 올립니다(`migration tag precondition failed` 방지).
올린 뒤 대시보드에서 토큰을 **즉시 삭제**하고 `/user/tokens/verify`가 `Invalid API Token`을 돌려주는지 확인합니다.

## 6. 배포 확인

```bash
curl https://svl-picture-box.lovesyat.workers.dev/ping
# {"ok":true,"service":"svl-picture-box","version":1,"bindings":{"kv":true,"rooms":true,"pin":true}}

curl -X POST https://svl-picture-box.lovesyat.workers.dev/auth \
  -H 'Content-Type: application/json' --data '{"pin":"<교사 PIN>"}'
# {"ok":true,"token":"<64자리>"}
```

## 7. API

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| GET | `/ping` | — | 상태·바인딩 확인 |
| POST | `/auth` | PIN | `{pin}` → `{token}` |
| POST | `/room` | PIN/토큰 | 학습지 저장 `{code, room}` |
| GET | `/room?code=` | — | 학생용 학습지 |
| POST | `/note/join` | — | `{code,no,symbols}` 그림 비밀번호 확인/최초 등록 |
| POST | `/note/submit` | — | `{code,no,symbols,answers}` 쪽지 제출/수정 |
| GET | `/note/mine?code=&no=&symbols=` | — | 내가 낸 답 |
| GET | `/note/state?code=&token=` | 토큰 | 제출 현황·쪽지 |
| POST | `/note/reset` | 토큰 | `{code,no}` 그림 비밀번호 초기화 |
| POST | `/note/open` | 토큰 | `{code,open}` 방 열기/닫기 |
| POST | `/quiz/create` | PIN/토큰 | (레거시) 퀴즈 저장(정답 포함, 학생에게는 벗겨서 제공) |
| GET | `/quiz/get?code=` | — | (레거시) 학생용 퀴즈(정답 제외) |
| POST | `/quiz/submit` | — | (레거시) `{code,name,no,answers,pid}` → 즉시 채점 결과 |
| GET | `/quiz/stats?code=&token=` | 토큰 | (레거시) 참여 인원·평균·문항별 정답률·점수표 |
| POST | `/quiz/open` | 토큰 | (레거시) 응답 받기/닫기 |

`symbols`는 그림 3개의 번호 배열(0~23)입니다. 화면의 그림판은 4색 × 6그림 = 24칸입니다.

## 8. 개인정보 · 보안

- 교사 PIN은 **Secret**에만 있고 HTML/JS에 평문이 없습니다. 교사용 요청은 `SHA-256(PIN)` 토큰으로 확인합니다.
- 그림 비밀번호는 `SHA-256('svl-note:'+코드+':'+번호+':'+그림)` 해시로만 저장합니다.
- 학생은 **번호 + 그림**만 쓰고 실명을 서버에 저장하지 않습니다.
- KV 키는 30일 뒤 자동 만료되고, 교사 화면의 「이 방의 기록 모두 지우기」가 DO 기록을 지웁니다.

## 9. 알아 둘 것

- 무료 플랜 요청 한도(하루 10만 회) 안에서 씁니다. 학생 30명이 2초마다 현황을 확인하는 교사 화면 1개를 더해도 하루 수업 몇 시간은 충분합니다.
- 쪽지함의 실시간은 2.2초 폴링입니다(교사 화면만).
- Worker가 없거나 끊기면 두 도구 모두 **이 기기에서만 연습하는 모드**로 안내 문구를 띄웁니다.
