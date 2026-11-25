# 1분 백지 복습 Worker 배포 안내

「1분 백지 복습 & 워드 클라우드」(`class/review_wordcloud.html`)의 실시간 방 Worker를 배포·갱신하는 순서입니다.
이 문서에는 비밀 값이 없습니다. API 토큰은 배포할 때만 잠깐 만들고 **배포 직후 지웁니다.**
`GEMINI_API_KEY`는 저장소에 커밋하지 말고 Secret으로만 넣습니다.

- Worker 코드: `docs/review_wordcloud_worker.js`
- 기본 주소(화면에 미리 들어 있음): `https://svl-review-wordcloud.lovesyat.workers.dev`
- 구성: Cloudflare Workers + Durable Objects(SQLite) · WebSocket Hibernation · Workers AI(`@cf/openai/gpt-oss-20b`) · Gemini는 키가 있을 때 우선
- 만든 날: 2026-11-25 (마이그레이션 `v1`, AI 바인딩 포함)

## 1. wrangler.toml

```toml
name = "svl-review-wordcloud"
main = "review_wordcloud_worker.js"
compatibility_date = "2026-11-01"

[ai]
binding = "AI"

[durable_objects]
bindings = [{ name = "ROOMS", class_name = "ReviewWordcloudRoom" }]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["ReviewWordcloudRoom"]

[observability]
enabled = true
```

> `new_sqlite_classes`를 써야 무료 플랜에서 Durable Objects SQLite 저장소가 열립니다.
> `class_name`은 코드의 `export class ReviewWordcloudRoom`, 바인딩 이름 `ROOMS`는 코드의 `env.ROOMS`와 같아야 합니다.
> `[ai]` 바인딩이 있으면 제출 검수와 AI 수업 정리가 Workers AI로 동작합니다. 없으면 1차 금칙어 검사만 하고 AI 요약은 실패합니다.

## 2. Secret 넣기 (선택)

```bash
npx wrangler secret put GEMINI_API_KEY   # https://aistudio.google.com/apikey
npx wrangler secret put GEMINI_MODEL     # 첫 모델을 바꿀 때 (기본 gemini-2.5-flash)
npx wrangler secret put ALLOW_ORIGIN     # 기본 https://chaneww.github.io
```

## 3. 배포

```bash
npm i -D wrangler
npx wrangler deploy
```

### 대시보드 API로 올릴 때 (임시 토큰)

Cloudflare 대시보드 → My Profile → API Tokens → **Create Token** → *Edit Cloudflare Workers* 템플릿.
Account 정책의 Account를 `Lovesyat@gmail.com's Account`로 지정하고(Zone 정책은 지워도 됩니다), 만료는 짧게(7일) 둡니다. 만들어진 토큰으로:

```bash
ACC=<계정 ID>   # 대시보드 주소의 dash.cloudflare.com/<ACC>/...

# 최초 배포 (마이그레이션 포함)
META='{"main_module":"review_wordcloud_worker.js","compatibility_date":"2026-11-01",
"bindings":[{"type":"ai","name":"AI"},
{"type":"durable_object_namespace","name":"ROOMS","class_name":"ReviewWordcloudRoom"}],
"migrations":{"new_tag":"v1","new_sqlite_classes":["ReviewWordcloudRoom"]},
"observability":{"enabled":true}}'

curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-review-wordcloud" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F "metadata=$META;type=application/json" \
  -F "review_wordcloud_worker.js=@docs/review_wordcloud_worker.js;type=application/javascript+module"

# workers.dev 주소 켜기 (한 번만 — 안 하면 error code: 1042 가 난다)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-review-wordcloud/subdomain" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"enabled":true,"previews_enabled":false}'
```

코드만 고쳐 올릴 때는 `metadata`에서 `"migrations"`를 **빼고** 올립니다
(`migration tag precondition failed` 오류 방지).

올린 뒤 대시보드에서 토큰을 **즉시 삭제**하고, `/user/tokens/verify`가 `Invalid API Token`을 돌려주는지 확인합니다.
(토큰에 `User API Tokens: Edit` 권한이 없으면 API로는 지울 수 없으니, API Tokens 목록에서 **Delete**로 지웁니다.)

## 4. 배포 확인

```bash
curl https://svl-review-wordcloud.lovesyat.workers.dev/health
curl https://svl-review-wordcloud.lovesyat.workers.dev/room/ABC123/status
```

```json
{"ok":true,"service":"svl-review-wordcloud","version":1,
 "ai":{"gemini":false,"workers":true},
 "models":{"gemini":[],"workers":["@cf/openai/gpt-oss-20b"]},
 "limits":{"submissions":150,"keywords":3,"keywordLength":24,"lineLength":140,"cloudWords":60}}
```

- `ai.workers: true` → Workers AI 바인딩이 붙었습니다. `ai.gemini: true` → Gemini를 먼저 시도합니다.
- `/room/{코드}/status`는 `{opened, question, submissions, locked, ended, rev}`를 돌려줍니다.
  학생이 코드를 넣었을 때 "방을 찾을 수 없음 / 잠김 / 닫힘"을 구분하는 데도 씁니다.

AI 정리만 따로 시험할 때(교사 PIN 필요):

```bash
curl -X POST https://svl-review-wordcloud.lovesyat.workers.dev/room/ABC123/summary \
  -H "Content-Type: application/json" --data '{"pin":"1234","lang":"ko"}'
```

## 5. 화면에서 확인

1. `https://chaneww.github.io/class/review_wordcloud.html` → **선생님으로 열기** → 마무리 질문(프리셋 사용) + PIN(4자리) → **새 방 열기**.
2. 상단 배지가 **실시간**인지 확인(연습이면 Worker 주소 문제).
3. **QR**로 다른 기기에서 학생 입장 → 별명 확인 → 낱말 1~3개 + 한 줄 요약 제출.
4. 3D 구름에 낱말이 뜨고, 같은 낱말을 여러 명이 쓰면 더 크고 밝아지는지 확인.
5. 낱말을 눌러 **한 줄 요약 패널**, 교사 화면에서 **삭제·낱말 숨기기**가 되는지 확인.
6. **🤖 AI 요약** → 수업 정리·오개념 카드가 뜨는지 확인, **📥 CSV** 저장 확인.
7. 끝나면 **설정 → 방 닫기**로 테스트 방을 정리합니다.

## 6. 알아 둘 것

- 방 데이터는 마지막 손길에서 **36시간**이 지나면 스스로 비웁니다(`alarm`).
- 교사 PIN은 `SHA-256(PIN + ':' + 방 코드)` 해시로만 저장되고, 화면·저장소 어디에도 평문이 없습니다.
- 학생은 기기별 익명 토큰(`cid`) 하나로 **한 번만** 제출하고, 같은 기기에서 다시 내면 덮어씁니다.
- 낱말은 `조사 떼기 + 띄어쓰기 제거 + 소문자 + 흔한 동의어`로 정규화해 셉니다.
  틀린 과학 개념은 AI가 막지 않습니다 — 오개념은 이 도구가 찾으려는 것입니다.
- 방 코드는 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` 6자리이고, 열기 전에 `/status`로 이미 쓰인 코드인지 확인합니다.
- Worker가 없거나 닿지 않으면 화면은 **연습 모드**(같은 브라우저의 탭끼리 BroadcastChannel)로 동작합니다.
