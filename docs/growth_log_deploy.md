# 「나의 성장 일지」 Worker 배포 안내 (svl-growth-log)

`class/growth_log.html`의 서버 쪽 Worker입니다. 기록은 **Durable Objects(SQLite)** 한 곳에 쌓이고,
학생은 자기 학번 기록만, 선생님은 전체 기록을 보고 고치고 지울 수 있습니다.
이 문서에는 비밀 값이 없습니다. API 토큰은 배포할 때만 잠깐 만들고 **배포 직후 지웁니다.**

- Worker 코드: `docs/growth_log_worker.js`
- 주소(화면에 이미 들어 있음): `https://svl-growth-log.lovesyat.workers.dev`
- 구성: Cloudflare Workers + Durable Objects(SQLite) · CORS 전체 허용 · PIN은 Secret
- 만든 날: 2026-12-03 (마이그레이션 `v1`, `GrowthLogRoom`)

## 1. wrangler.toml

```toml
name = "svl-growth-log"
main = "growth_log_worker.js"
compatibility_date = "2026-11-01"

[durable_objects]
bindings = [{ name = "ROOMS", class_name = "GrowthLogRoom" }]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["GrowthLogRoom"]

[observability]
enabled = true
```

> `new_sqlite_classes`를 써야 무료 플랜에서 Durable Objects SQLite 저장소가 열립니다.
> 코드의 `export class GrowthLogRoom`과 `env.ROOMS` 이름이 위 설정과 같아야 합니다.

## 2. PIN Secret (필수)

코드에 PIN 기본값은 없습니다. 두 Secret 을 넣지 않으면 `/auth` 가 401 로 막혀 아무도 들어올 수 없습니다.
이미 배포된 `svl-growth-log` 는 지금 쓰는 PIN 그대로 동작합니다(이 문서를 바꿔도 이미 올라간 Worker 는 바뀌지 않습니다).
Worker 코드를 다시 올릴 때는 아래 두 Secret 을 반드시 설정하세요. PIN 값은 저장소에 적지 않습니다.

```bash
npx wrangler secret put STUDENT_PIN   # 필수 — 학생 공통 PIN (값은 여기에 적지 않습니다)
npx wrangler secret put TEACHER_PIN   # 필수 — 선생님 모아보기·수정·삭제 (학생 PIN 과 다른 값 권장)
```

- 두 값을 다르게 넣으면 학생은 자기 기록만, 선생님만 전체·수정·삭제를 할 수 있습니다.
- 지금은 학생 PIN과 선생님 PIN이 같은 값이라, 학생도 `/entries?role=teacher`를 부를 수 있습니다.
  분리하려면 `TEACHER_PIN`만 다른 값으로 넣으면 됩니다(화면 수정 없음).

## 3. 배포

```bash
npx wrangler deploy
```

### 대시보드 API로 올릴 때 (임시 토큰)

Cloudflare 대시보드 → My Profile → API Tokens → **Create Token** → *Edit Cloudflare Workers* 템플릿.
Account 정책의 Account를 `Lovesyat@gmail.com's Account`로 지정하고(Zone 정책은 삭제), 만료는 짧게(7일) 둡니다.

```bash
ACC=<계정 ID>   # dash.cloudflare.com/<ACC>/...

META='{"main_module":"growth_log_worker.js","compatibility_date":"2026-11-01",
"bindings":[{"type":"durable_object_namespace","name":"ROOMS","class_name":"GrowthLogRoom"}],
"migrations":{"new_tag":"v1","new_sqlite_classes":["GrowthLogRoom"]},
"observability":{"enabled":true}}'

curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-growth-log" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F "metadata=$META;type=application/json" \
  -F "growth_log_worker.js=@docs/growth_log_worker.js;type=application/javascript+module"

# workers.dev 주소 켜기 (한 번만, 안 하면 error code: 1042)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-growth-log/subdomain" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"enabled":true,"previews_enabled":false}'
```

코드만 고쳐 올릴 때는 `metadata`에서 `"migrations"`를 **빼고** 올립니다(`migration tag precondition failed` 방지).

올린 뒤 대시보드에서 토큰을 **즉시 삭제**하고, `/user/tokens/verify`가 `Invalid API Token`을 돌려주는지 확인합니다.

## 4. 배포 확인

```bash
curl https://svl-growth-log.lovesyat.workers.dev/health
curl -X POST https://svl-growth-log.lovesyat.workers.dev/auth \
  -H 'Content-Type: application/json' --data '{"studentId":"20501","pin":"<학생 PIN>"}'
```

```json
{"ok":true,"service":"svl-growth-log","version":1,"class":"문산중 2학년 5반","students":27}
{"ok":true,"role":"student","studentId":"20501","studentNo":1,"name":"01번 학생","class":"문산중 2학년 5반"}
```

## 5. API

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| GET | `/health` | — | 상태 |
| POST | `/auth` | `{studentId, pin}` 또는 `{role:'teacher', pin}` | 로그인·이름 반환 |
| GET | `/entries?studentId=&pin=` | 학생 | 내 기록만 |
| GET | `/entries?role=teacher&pin=&subject=&category=&studentId=&q=` | 교사 | 전체·필터 |
| POST | `/entries` | 학생 | `{studentId, pin, subject, category, title, content}` |
| PUT | `/entries/{id}` | 교사 | `{pin, subject?, category?, title?, content?}` |
| DELETE | `/entries/{id}?pin=` | 교사 | 삭제 |
| GET | `/names?role=teacher&pin=` | 교사 | 학생 이름표(기본 `01번 학생`) |
| PUT | `/names` | 교사 | `{pin, names:{'20501':'이름'}}` |

## 6. 알아 둘 것

- 학생 PIN·교사 PIN은 저장소에 없습니다(Secret 필수, 코드에 기본값 없음). 화면의 `PIN_SHA`는 서버 미연결 시 잠금용 해시입니다.
- 학생 실명은 기본으로 내려가지 않고 `01번 학생`처럼 번호로 표시됩니다. 선생님이 `PUT /names`로 넣을 때만 서버에 남습니다.
- Durable Object 하나(`munsan-2-5`)에 기록 5,000건까지 받습니다.
- 화면은 서버에 닿지 않아도 이 기기(localStorage)에 기록을 남기고, 연결되면 `☁️ 서버로 보내기`로 올립니다.
- 선택 사항인 Apps Script 백업 시트는 Cloudflare 저장이 실패했을 때만 호출됩니다.
