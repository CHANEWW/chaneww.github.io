# 고민 구름 Worker 배포 안내

「고민 구름」(`class/worry_cloud.html`)의 안전 검수·실시간 저장 Worker를 배포하는 순서입니다.
이 문서에는 비밀 값이 없습니다. **GEMINI_API_KEY는 절대 저장소에 커밋하지 말고 Secret으로만 넣습니다.**

- Worker 코드: `docs/worry_cloud_worker.js`
- 기본 주소(화면에 미리 들어 있음): `https://svl-worry-cloud.lovesyat.workers.dev`
- 구성: Cloudflare Workers + Durable Objects(SQLite) · WebSocket Hibernation · Gemini 4모델 자동 폴백

## 1. wrangler.toml

배포 폴더에 아래 내용으로 `wrangler.toml`을 만듭니다. `main` 경로는 실제 파일 위치에 맞춥니다.

```toml
name = "svl-worry-cloud"
main = "worry_cloud_worker.js"
compatibility_date = "2026-11-01"

[durable_objects]
bindings = [{ name = "ROOMS", class_name = "WorryCloudRoom" }]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["WorryCloudRoom"]

[observability]
enabled = true
```

> `new_sqlite_classes`를 써야 무료 플랜에서 Durable Objects SQLite 저장소가 열립니다.
> `class_name`은 코드의 `export class WorryCloudRoom`과 같아야 하고, 바인딩 이름 `ROOMS`도 코드의 `env.ROOMS`와 같아야 합니다.

## 2. Secret 넣기

```bash
npx wrangler secret put GEMINI_API_KEY
# 붙여넣기: https://aistudio.google.com/apikey 에서 받은 키 (화면에 남기지 않음)
```

선택:

```bash
npx wrangler secret put GEMINI_MODEL     # 첫 모델을 바꾸고 싶을 때 (기본 gemini-2.5-flash)
npx wrangler secret put ALLOW_ORIGIN     # 기본 https://chaneww.github.io
```

## 3. 배포

```bash
npm i -D wrangler
npx wrangler deploy
```

## 4. 배포 확인

```bash
curl https://svl-worry-cloud.lovesyat.workers.dev/
```

아래처럼 나오면 정상입니다.

```json
{"ok":true,"service":"svl-worry-cloud","version":1,"ai":true,"models":["gemini-2.5-flash","gemini-2.5-flash-lite","gemini-2.0-flash","gemini-2.0-flash-lite"],"time":"..."}
```

- `"ai":true` → Gemini 키가 들어갔습니다.
- `"ai":false` → 키가 없어 1차 금칙어 검사만 동작합니다(요정은 미리 쓴 위로 문장으로 대체).

## 5. 화면에서 확인

1. `https://chaneww.github.io/class/worry_cloud.html` 접속 → 오른쪽 위 ⚙️(선생님) → 새 하늘 열기(PIN 4자리).
2. 상단 배지가 **연습 모드 → 실시간**으로 바뀌는지 확인.
3. 📱 참여 QR을 다른 기기(폰)로 찍어 들어가 고민을 올리고, 선생님 화면에 바로 뜨는지 확인.
4. 비난 문장(예: "너는 진짜 바보 같아")을 올려 *"조금 더 따뜻한 표현으로 바꿔 볼까요?"* 카드가 뜨는지 확인.
5. 위기 문장(예: "요즘 죽고 싶을 만큼 힘들어")을 올려 1388·109·Wee클래스 안내 카드가 뜨고, 선생님 화면에만 `돌봄 필요`가 보이는지 확인.

## 6. 문제가 생기면

- 화면이 계속 **연습 모드**면: ⚙️ 설정의 Worker 주소가 `https://svl-worry-cloud.lovesyat.workers.dev`인지, `/?ping=1`이 응답하는지 확인.
- 401/403이 나면: `GEMINI_API_KEY` Secret이 없는지 확인(키가 없으면 AI 검수만 건너뛰고 저장은 됩니다).
- 429가 나면: Gemini 무료 한도입니다. 잠시 뒤 다시 시도하거나 `GEMINI_MODEL`을 `gemini-2.5-flash-lite`로.
- 잘못 배포했으면 Cloudflare 대시보드에서 Worker를 지우면 화면은 자동으로 연습 모드로 돌아갑니다.
