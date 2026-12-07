# 오늘의 관제실 동기화 Worker 재배포 안내 (svl-start-sync)

`dashboard/` 와 `class/absence_form.html`, `work.html` 의 PIN 동기화를 담당하는 Worker입니다.
2026-12-07에 **결석계 누가기록용 `/absence` 엔드포인트**가 더해졌습니다. 이 파일은 레드젤리가 배포하지 않으며,
**찬우 선생님이 Cloudflare 대시보드에서 직접 재배포**해야 새 엔드포인트가 켜집니다.
재배포 전에도 앱은 `/absence` 404를 받으면 이 기기 저장(로컬) 모드로 조용히 동작합니다.

- Worker 코드: `docs/start_sync_worker.js`
- 주소(화면에 이미 들어 있음): `https://svl-start-sync.lovesyat.workers.dev`
- 저장소: KV namespace 하나(`START_KV`) — `state:v1`(관제실 상태), `absence:v1`(결석계 암호문)
- 비밀: `START_PIN` (PIN 값은 이 문서에 적지 않습니다)

## 1. 다시 올리는 순서 (대시보드)

1. Cloudflare 대시보드 → **Workers & Pages** → `svl-start-sync` → **Edit code**.
2. `docs/start_sync_worker.js` 내용을 모두 복사해 붙여넣고 **Deploy**.
3. 같은 Worker의 **Settings → Variables and Secrets** 에서 아래가 그대로인지 확인합니다.
   - KV binding: `START_KV` → 기존 namespace
   - Secret: `START_PIN` (기존 값 유지, 새로 만들지 않아도 됩니다)
   - 선택: `ALLOW_ORIGIN` = `https://chaneww.github.io`
4. 배포 뒤 확인: 브라우저에서 `https://svl-start-sync.lovesyat.workers.dev/absence` 를 열면
   토큰이 없어 `{"error":"unauthorized"}` 가 나오면 정상입니다(404가 아니면 새 코드가 올라간 것).
   `/ping` 응답의 `"version"` 이 `2`, `"absence"` 가 `true` 인지로도 확인할 수 있습니다.

## 2. 새 엔드포인트

| 메서드 | 경로 | 인증 | 하는 일 |
|---|---|---|---|
| GET | `/absence` | `X-Start-Token` | 저장된 암호문 `{payload:{v,savedAt,iv,ct}}` 읽기 (없으면 `payload:null`) |
| PUT | `/absence` | `X-Start-Token` | 암호문 저장. 1.5MB를 넘으면 413 `too_large` |

`X-Start-Token` 은 기존 `/state` 와 같은 값입니다 — `SHA-256("svl-start:" + PIN)`.
서버는 `iv`·`ct`(AES-GCM 암호문)만 보관하고 **내용을 풀지 않습니다.** 학생 이름·사유는 기기에서
PIN으로 유도한 키로 암호화된 뒤에만 오릅니다.

## 3. 프론트엔드 확인

- `class/absence_form.html` → 누가기록 카드의 **🔐 PIN 동기화**
- `dashboard/index.html` → 출결 카드의 **결석계에 누가기록**
- PIN은 코드·저장소에 없고, 업무 탭에서 연 같은 탭의 세션 PIN 또는 그때 입력한 PIN만 씁니다.
