# 📄 실험 보고서 · ⚡ 전기회로 수행평가 제출 Worker — 배포 안내 (svl-exam-submit)

`class/report.html` 과 `labs/physics/electric/electriccircuit_performance.html` 의 서버입니다.
구글 스프레드시트 + Apps Script v2 웹앱을 대신합니다.

> **현재 상태 (2026-12-03 배포 완료)**
> - Worker `svl-exam-submit` 이 배포되어 있습니다. `?action=ping` 응답 확인.
> - Durable Objects(SQLite) 하나(`idFromName('munsan-circuit')`, class `ExamStore`)에 반별 설정과 제출 기록을 저장합니다.
> - 기존 `시험관리` 14개 반 설정(PIN 1001~1014 · 마감 · 문제 · 1인1회제출)과 제출 기록 1건을 이관했습니다.
> - 반별 PIN·마스터 코드·관리 키는 **공개 저장소에 없습니다.** Cloudflare Secret 과 서버 내부에만 있습니다.

- Worker 이름: `svl-exam-submit`
- 주소: `https://svl-exam-submit.lovesyat.workers.dev`
- 소스: `docs/exam_submit_worker.js`
- 저장소: Durable Object SQLite (`classes`, `submissions` 테이블)

## 1. 배포 (wrangler)

```toml
name = "svl-exam-submit"
main = "exam_submit_worker.js"
compatibility_date = "2026-11-01"

[[durable_objects.bindings]]
name = "EXAM"
class_name = "ExamStore"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["ExamStore"]

[observability]
enabled = true
```

```bash
npx wrangler deploy
```

## 2. Secret (필수)

| 이름 | 설명 |
|---|---|
| `MASTER_CODE` | 교사 마스터 코드. 없으면 교사 기능(목록·설정·CSV)이 잠깁니다. |
| `ADMIN_KEY` | 이관·백업용 관리 키 (`?action=seed` · `?action=export`) |
| `CLASS_PINS` | (선택) `1반=1001,2반=1002,…` 형태로 PIN 을 Secret 에서 덮어쓸 때 |

```bash
npx wrangler secret put MASTER_CODE
npx wrangler secret put ADMIN_KEY
```

## 3. API

| 요청 | 설명 |
|---|---|
| `GET ?action=ping` | 연결 확인 |
| `GET ?action=enter&grade=&cls=&num=&name=&pin=` | 학생 입장 확인 → 문제·마감·1인1회 여부 |
| `GET ?action=teacher_list&master=` | 14개 반 설정 |
| `GET ?action=teacher_set&master=&cls=&status=\|pin=\|deadline=\|problem=\|oneTime=` | 반 설정 변경 |
| `GET ?action=teacher_submissions&master=[&cls=]` | 제출 내역(사진 주소 포함) |
| `POST {className, studentNum, studentName, grade, school, pin, timestamp, summary, imageBase64, …}` | 제출 |
| `GET /photo?k=<photo_key>` | 제출 사진 |
| `POST ?action=seed` (X-Admin-Key) | 반 설정·제출 기록 전체 교체 |
| `GET ?action=export` (X-Admin-Key) | 백업 |

GET 은 JSON·JSONP 둘 다 지원합니다(`?callback=함수명`).

## 4. 서버 규칙

- `시험관리` 의 그 반이 **열림**일 때만 입장·제출됩니다.
- 반별 **입장 코드(PIN)** 가 같아야 합니다.
- 마감시각(`HH:MM` 또는 `YYYY-MM-DD HH:MM`)이 지나면 막힙니다.
- `1인1회제출=예` 이면 같은 번호는 다시 제출할 수 없습니다.
- 문제 내용은 서버에만 있고 학생 HTML 에는 없습니다.
- 제출 사진은 1.8MB 까지 서버에 저장되고, 넘으면 기록만 남기고 사진은 저장하지 않습니다.

## 5. 교사 화면

`electriccircuit_performance.html?teacher=1` → 마스터 코드 → [🔗 연결]

- 반별 상태·PIN·마감·문제를 바로 고칠 수 있습니다.
- **[📥 제출 내역 CSV 다운로드]** — 엑셀에서 바로 열리는 UTF-8 BOM CSV. 반·번호·이름·학년·제출시각·회로 요약·보안로그·사진 주소가 들어갑니다.
- [👀 교사 미리보기] 는 서버에 기록하지 않습니다.

## 6. 이관 기록 (2026-12-03)

- 반 설정 14건: `1반`~`14반`, 상태 모두 `닫힘`, PIN `1001`~`1014`, 문제 1종, 1인1회 `예`.
- 제출 1건: 1반 1번(2026-11-25 13:48) — 사진은 기존 Google Drive 링크를 `photo_src` 로 보관.
- 이관 후 테스트 제출은 원본 데이터로 다시 시드해 지웠습니다.
