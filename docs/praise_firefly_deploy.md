# 칭찬 반딧불이 Worker 배포 안내

「칭찬 반딧불이」(`class/praise_firefly.html`)의 안전 검수·실시간 저장 Worker를 배포하는 순서입니다.
이 문서에는 비밀 값이 없습니다. **GEMINI_API_KEY는 절대 저장소에 커밋하지 말고 Secret으로만 넣습니다.**

- Worker 코드: `docs/praise_firefly_worker.js`
- 기본 주소(화면에 미리 들어 있음): `https://svl-praise-firefly.lovesyat.workers.dev`
- 구성: Cloudflare Workers + Durable Objects(SQLite) · WebSocket Hibernation · Workers AI(`@cf/openai/gpt-oss-20b`) · Gemini는 키가 있을 때 우선 사용

## 1. wrangler.toml

```toml
name = "svl-praise-firefly"
main = "praise_firefly_worker.js"
compatibility_date = "2026-11-01"

[ai]
binding = "AI"

[durable_objects]
bindings = [{ name = "ROOMS", class_name = "PraiseFireflyRoom" }]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["PraiseFireflyRoom"]

[observability]
enabled = true
```

> `new_sqlite_classes`를 써야 무료 플랜에서 Durable Objects SQLite 저장소가 열립니다.
> `class_name`은 코드의 `export class PraiseFireflyRoom`과 같아야 하고, 바인딩 이름 `ROOMS`도 코드의 `env.ROOMS`와 같아야 합니다.
> `[ai]` 바인딩이 있으면 2차 검수가 Workers AI로 동작합니다. 없으면 1차 금칙어 검사만 동작합니다.

## 2. Secret 넣기 (선택)

```bash
npx wrangler secret put GEMINI_API_KEY
# 붙여넣기: https://aistudio.google.com/apikey 에서 받은 키 (화면에 남기지 않음)
```

선택:

```bash
npx wrangler secret put GEMINI_MODEL   # 첫 모델을 바꾸고 싶을 때 (기본 gemini-2.5-flash)
npx wrangler secret put ALLOW_ORIGIN   # 기본 https://chaneww.github.io
```

## 3. 배포

```bash
npm i -D wrangler
npx wrangler deploy
```

이미 배포된 뒤 코드만 고칠 때는 `metadata`에서 `migrations`를 빼고 올려야 합니다
(`Actor migration tag precondition failed` 오류 방지). 대시보드 API로 올릴 때의 `metadata` 예시:

```json
{
  "main_module": "praise_firefly_worker.js",
  "compatibility_date": "2026-11-01",
  "bindings": [
    { "type": "ai", "name": "AI" },
    { "type": "durable_object_namespace", "name": "ROOMS", "class_name": "PraiseFireflyRoom" }
  ],
  "observability": { "enabled": true }
}
```

## 4. 배포 확인

```bash
curl https://svl-praise-firefly.lovesyat.workers.dev/health
```

아래처럼 나오면 정상입니다.

```json
{"ok":true,"service":"svl-praise-firefly","version":1,"ai":{"gemini":false,"workers":true},
 "models":{"gemini":[],"workers":["@cf/openai/gpt-oss-20b"]},"tags":["care","courage","effort","idea","humor","together"],
 "reactions":["heart","clap","sparkle"],"time":"..."}
```

- `ai.workers: true` → Workers AI 바인딩이 붙었습니다.
- `ai.gemini: true` → GEMINI_API_KEY가 들어가 Gemini를 먼저 시도합니다(실패하면 Workers AI로 자동 폴백).

## 5. 화면에서 확인

1. `https://chaneww.github.io/class/praise_firefly.html` 접속 → 오른쪽 위 ⚙️(선생님) → 새 숲 열기(PIN 4자리).
2. 상단 배지가 **연습 모드 → 실시간**으로 바뀌는지 확인.
3. 📱 참여 QR을 다른 기기로 찍어 들어가 칭찬을 올리고, 선생님 화면에 바로 뜨는지 확인.
4. 칭찬을 가장한 비꼼(예: "역시 넌 못하는 게 없어서 문제야")을 올려 *"조금 더 따뜻한 표현으로 바꿔 볼까요?"* 카드와 순화 문장이 뜨는지 확인.
5. 전화번호가 들어간 글(예: "010-1234-5678로 연락해")이 **개인정보**로 막히는지 확인.
6. 교사 PIN으로 테스트 글을 삭제하고 숲을 비워 정리합니다.

## 6. 문제가 생기면

- 화면이 계속 **연습 모드**면: ⚙️ 설정의 Worker 주소가 `https://svl-praise-firefly.lovesyat.workers.dev`인지, `/health`가 응답하는지 확인.
- 검수가 너무 오래 걸리면: Workers AI 응답이 느린 경우입니다. `AI` 바인딩을 확인하거나 Gemini 키를 넣어 우선 사용하게 합니다.
- 429가 나오면: Workers AI/Gemini 무료 한도입니다. 잠시 뒤 다시 시도합니다.
- 잘못 배포했으면 Cloudflare 대시보드에서 Worker를 지우면 화면은 자동으로 연습 모드로 돌아갑니다.
