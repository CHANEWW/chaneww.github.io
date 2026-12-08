# WORKLOG · chaneww.github.io 커밋 로그

`main` 에 푸시될 때마다 GitHub Actions(`.github/workflows/worklog.yml`)가 방금 커밋을 이 아래에 한 건씩 더합니다.
클로드·피클은 작업을 시작하기 전에 이 파일의 최근 내역을 보고 무엇이 바뀌었는지 확인합니다.
(최신 60건 유지 · 최신이 위 · 시각은 KST)

<!-- WORKLOG_LATEST -->

### 2026-12-08 10:24 · 5c8b04a · 박찬우
대시보드: 한 줄에 나란한 카드들의 아래쪽 높이가 달력 때문에 어긋나던 것을 맞춤(달력 둘째 줄이 비면 한 줄로 취급)
- `dashboard/index.html`

### 2026-12-08 10:23 · 62be379 · 박찬우
대시보드: 시간표 PIN을 가려서 입력하는 창으로 바꾸고, PIN이 맞으면 시간표·우리 반·서버 저장·서비스 상태를 한 번에 활성화
- `dashboard/index.html`

### 2026-12-08 10:21 · 390b53f · CHANEWW
사진 → QR 복습 퀴즈 삭제: class/photo_quiz.html·webmanifest 제거, 메인·업무·대시보드·i18n·문서 참조 정리
- `CLAUDE.md`
- `README.md`
- `class/photo_quiz.html`
- `class/photo_quiz.webmanifest`
- `dashboard/index.html`
- `docs/picture_box_deploy.md`
- `docs/picture_box_worker.js`
- `index.html`
- … 외 3개 파일

### 2026-12-08 10:19 · 41f1e84 · 박찬우
대시보드: 왼쪽 탭 이름 「오늘」을 「메인」으로 변경
- `dashboard/index.html`

### 2026-12-08 10:16 · 5683f79 · 박찬우
대시보드: 퀵 워프에서 유튜브 바로가기 삭제
- `dashboard/index.html`

### 2026-12-08 10:14 · c4dced8 · 박찬우
대시보드: 지금 우리 반은 5반·7반 캡슐을 누르면 바로 선택 표시가 옮겨 가도록 수정
- `dashboard/index.html`

### 2026-12-08 10:04 · a585c9d · 박찬우
대시보드: 탭 안 카드 겹침 간격 수정·시간표 제목 단순화·카드 이동(어디든 닿으면 밀기·맨 끝)·가로·세로 크기 조절·크기 한 번에 맞추기·날씨 글씨를 온도 위로 정리
- `dashboard/index.html`
- `docs/start_sync_worker.js`

### 2026-12-08 00:29 · 8cb9443 · Claude
대시보드: 왼쪽 탭 7개(오늘·지금 우리 학교는·지금 우리 반은·수업·업무·읽을거리·운영) 도입, 학교·우리 반 고정 카드 추가
- `dashboard/index.html`

### 2026-12-07 15:50 · 9880ccd · CHANEWW
Normalize imported Excalidraw line coordinates
- `class/whiteboard.js`

### 2026-12-07 15:46 · faeba31 · CHANEWW
Add Excalidraw-style whiteboard page to the work tab
- `class/whiteboard.html`
- `class/whiteboard.js`
- `class/whiteboard.webmanifest`
- `work.html`

### 2026-12-07 15:42 · d3e87d7 · 박찬우
대시보드: 서버 동기화 상태를 상단 캡슐로 표시·업무탭 PIN 자동 연결·이름·테마도 서버 저장, start Worker v3(시간표 학교·교사·설정값 보존)
- `dashboard/index.html`
- `docs/start_sync_worker.js`

### 2026-12-07 15:37 · 07816e4 · 박찬우
대시보드: visionOS 유리 다듬기 — 흐린 실내 배경·밝은 유리판·테두리 빛·색 원판 아이콘·흰 캡슐 선택·마우스 하이라이트
- `dashboard/index.html`

### 2026-12-07 15:09 · 8467e6b · 박찬우
대시보드: visionOS 그래파이트 유리 디자인(어두운 테마) 적용·기본값으로, 휴대폰 상단 제목·버튼 겹침 수정
- `dashboard/index.html`

### 2026-12-07 15:01 · 3abf830 · 박찬우
대시보드: 교육뉴스 최신 5개만 표시, 오늘의 과학사에 「더 알아보기」(새 창 검색) 버튼 추가
- `dashboard/index.html`

### 2026-12-07 14:57 · 069d9c5 · 박찬우
대시보드: 오늘의 과학사를 쉬운 설명이 붙은 자체 목록으로 교체(위키 연동 제거), 시간표 세로 압축·다음 수업 안내 삭제
- `dashboard/index.html`

### 2026-12-07 14:56 · 6f34546 · CHANEWW
Add capacity meter to drop/ and move lessons card first in work.html
- `drop/app.js`
- `drop/index.html`
- `drop/styles.css`
- `drop/sw.js`
- `work.html`

### 2026-12-07 14:48 · 29ace53 · 박찬우
대시보드: 시간표를 「지금 우리 학교는」 주간 양식(지금 교시·다음 수업, 크기·높이 조절)으로 교체, 오늘의 과학사 한 주제만, 교육뉴스 헤드라인 크고 진하게
- `dashboard/index.html`

### 2026-12-07 11:00 · aca3fee · CHANEWW
결석계 누가기록: PIN AES-GCM 암호화 동기화(/absence)·삭제 표시 병합·대시보드 연동
- `class/absence_form.html`
- `class/absence_sync.js`
- `dashboard/index.html`
- `docs/start_sync_deploy.md`
- `docs/start_sync_worker.js`

### 2026-12-07 10:29 · 0374768 · CHANEWW
Dashboard: fill attendance roster with real names from START sync, never overwrite real names with initials
- `dashboard/index.html`
- `dashboard/sw.js`

### 2026-12-07 09:44 · fec6f05 · CHANEWW
Dashboard: 결석계 선반이 빈 안내문도 전체 폭으로 펴지게
- `dashboard/index.html`

### 2026-12-07 09:42 · 882a8f8 · CHANEWW
Dashboard: 좁은 폭에서 출결 카드의 결석계 선반을 전체 폭 그리드로, 누계 표 높이 확대
- `dashboard/index.html`

### 2026-12-07 09:39 · bb3cd29 · CHANEWW
Dashboard: 「지금 우리 반은」 명단 불러오기 버튼(출결 명단 초성 채우기)·결석계 카드 이름/학급 간격·SW v3
- `dashboard/index.html`
- `dashboard/sw.js`

### 2026-12-07 09:17 · ad642f8 · CHANEWW
Dashboard: class attendance records with absence certificate download, calendar size presets, dense grid packing
- `dashboard/index.html`
- `dashboard/sw.js`
- `docs/start_sync_worker.js`

### 2026-12-06 22:27 · 755ff0e · 박찬우
가상실험: 열팽창·발열 반응과 흡열 반응 3D 추가(허브·3D 허브·탐구학습지·README·5개국어 등록)
- `README.md`
- `class/worksheet_archive.html`
- `index.html`
- `index_3d.html`
- `labs/chemistry/reaction/exo_endothermic.html`
- `labs/chemistry/reaction/exo_endothermic.webmanifest`
- `labs/common/i18n.js`
- `labs/physics/thermo/thermal_expansion.html`
- … 외 1개 파일

### 2026-12-06 22:22 · 97a4987 · PARK
Add IndexNow workflow for URL submission
- `.github/workflows/indexnow.yml`

### 2026-12-06 22:04 · a5328df · CHANEWW
색인: IndexNow 키 파일 + 제출 스크립트(워크플로는 GitHub 웹에서 추가 — 앱 권한에 workflows 없음)
- `.github/scripts/indexnow.py`
- `efc6ed8d1e738528c994da011fac59cb.txt`

### 2026-12-06 21:42 · 32ae36f · 박찬우
리퀴드 글래스: 메인·업무·대시보드에 공용 유리 디자인(labs/common/liquid-glass.css·js) — 기기 성능 따라 high/mid/low 단계, 스크롤이 느리면 자동 강등, 크롬 빠른 기기는 가장자리 굴절
- `dashboard/index.html`
- `index.html`
- `labs/common/liquid-glass.css`
- `labs/common/liquid-glass.js`
- `work.html`

### 2026-12-06 18:14 · 3bd833e · CHANEWW
접속 통계 위젯: 국가 막대 표시·모바일 1열 정리
- `start/index.html`

### 2026-12-06 18:11 · 8218877 · CHANEWW
분석: Cloudflare Web Analytics + 국가별 접속 통계(Worker svl-analytics)·대시보드 위젯
- `404.html`
- `class/absence_form.html`
- `class/classseat.html`
- `class/finger_number_play.html`
- `class/group.html`
- `class/growth_log.html`
- `class/hourglass.html`
- `class/lab_safety_sim.html`
- … 외 183개 파일

### 2026-12-06 10:33 · 6764d92 · CHANEWW
가상실험: 상태 변화 — 가로모드 라벨 글자 크기(13/12px) 유지, compact-mark 글자 크기는 화면별 규칙을 따르게
- `labs/chemistry/state/phasechange.html`

### 2026-12-06 10:19 · 230c9ca · CHANEWW
가상실험: 상태 변화 — 안내 캡슐 1줄, 라벨 15~25% 축소, 정답이 제자리에서 바로 표시
- `labs/chemistry/state/phasechange.html`

### 2026-12-06 08:59 · 51f32d8 · 박찬우
가상실험: 조절 패널 폭 눌림(52px) 해소(i18n 글자맞춤 제외), 혼합물 분리 크로마토그래피 전개액 스포이트, index_3d 정적 고정 개수 문구 제거
- `index_3d.html`
- `labs/chemistry/state/mixture_separation_methods.html`
- `labs/common/ui-layout.js`

### 2026-12-06 08:38 · 7e076ac · 박찬우
가상실험: 단색 배경 20종을 위아래 그라데이션으로(SVLReal.applyBg 추가, 야간모드 호출 호환)
- `labs/biology/energy/breathingexercise.html`
- `labs/chemistry/state/boylecharles.html`
- `labs/chemistry/state/hydrogenbond.html`
- `labs/chemistry/state/phasechange.html`
- `labs/common/realism.js`
- `labs/earthscience/space/eclipse.html`
- `labs/earthscience/space/moonphase.html`
- `labs/physics/electric/electromagneticforce.html`
- … 외 13개 파일

### 2026-12-06 08:35 · e0b6664 · 박찬우
가상실험 공통: 안내 캡슐 자동 숨김(+? 다시 보기) · 교실 TV 모드(📺 글자 확대) 추가
- `labs/common/ui-layout.css`
- `labs/common/ui-layout.js`

### 2026-12-06 08:32 · f1ea322 · 박찬우
가상실험: 용해도 — 시작 시 조건 패널만 열어 그래프 패널이 시료 칩을 가리던 겹침 해소
- `labs/chemistry/reaction/solubility.html`

### 2026-12-06 08:31 · a154a22 · 박찬우
가상실험: 용해도 — 시료 선택 시 물 3방울 스포이트 연출(reagent-fx 적용)
- `labs/chemistry/reaction/solubility.html`

### 2026-12-06 08:29 · 6cec9b0 · 박찬우
가상실험: 크로마토그래피 — 전개액 스포이트 2방울 연출 후 전개 시작(reagent-fx 적용)
- `labs/chemistry/reaction/chromatography.html`

### 2026-12-06 08:27 · ba9cf98 · 박찬우
가상실험: 혼합물 분리 방법 — 라벨 리더 라인·간격 조정, 유리 불투명도·외곽 강화
- `labs/chemistry/state/mixture_separation_methods.html`

### 2026-12-06 08:26 · e191d01 · 박찬우
가상실험: 상태 변화 — 가열·냉각 버튼 추가(물 가열 곡선: 융해·끓음 구간 온도 평탄, 입자 운동 활발도·불꽃 연동), 사전 2건 추가
- `labs/chemistry/state/phasechange.html`
- `labs/common/i18n.js`

### 2026-12-06 08:24 · b1ff01c · 박찬우
가상실험: 상태 변화 — 미공개 라벨을 원형 배지(❓·①~⑥)로 축소, 공개 후 라벨 겹침 해소(전환 종료 시 크기 재측정)
- `labs/chemistry/state/phasechange.html`

### 2026-12-06 08:18 · e132070 · 박찬우
가상실험: 생물다양성 — 저사양(LOW)에서 풀 3000·해상도 비율 1.25·하늘 분할 축소
- `labs/biology/diversity/biodiversity.html`

### 2026-12-06 08:16 · 49ab5a6 · 박찬우
가상실험: 주기율표 3D — 넓은 화면(≥1200px)에서 원자 모형을 표 아래 상시 패널로 고정(하단 공백 해소), 모바일은 기존 모달 유지
- `labs/chemistry/composition/periodic_table_3d.html`

### 2026-12-06 08:11 · d40e230 · 박찬우
가상실험: 분별 깔때기 — 3D 콕 직접 클릭·손잡이 90도 회전 애니메이션(버튼과 상태 일치)
- `labs/chemistry/state/mixture_separation.html`

### 2026-12-06 08:09 · 6340676 · 박찬우
가상실험: 열평형 — 시편을 직접 끌어 비커 위에 놓으면 투입(밖에서 놓으면 원위치)
- `labs/physics/thermo/thermal_equilibrium.html`

### 2026-12-06 08:08 · 7729769 · 박찬우
가상실험: 볼록 렌즈 — 물체 화살표 직접 드래그로 물체 거리 a 변경(슬라이더·상 거리·배율 동기화)
- `labs/physics/light/convexlens.html`

### 2026-12-06 08:07 · 02f57ba · 박찬우
가상실험: 케플러 행성·달의 위상 달 직접 드래그 조작(궤도 위 위치·위상 실시간 갱신)
- `labs/earthscience/space/kepler.html`
- `labs/earthscience/space/moonphase.html`

### 2026-12-06 08:06 · 59078c6 · 박찬우
가상실험: 계절 — 지구 직접 드래그로 공전 날짜 변경(절기 ±3° 스냅), index_3d 실험 개수 자동 계산
- `index_3d.html`
- `labs/earthscience/space/seasons.html`

### 2026-12-06 08:05 · 220b2b1 · 박찬우
문서: README 수업 슬라이드 수치 24파일/18덱 정정, Worker 주석 실명 제거, sitemap lastmod를 git 날짜로 갱신(scripts/update_sitemap.py 추가)
- `README.md`
- `docs/pickle_desk_worker.js`
- `scripts/update_sitemap.py`
- `sitemap.xml`

### 2026-12-06 08:04 · b09aa3b · 박찬우
다국어: 밀도탑·상태변화 안내 문구 5개국어 사전 추가 + SVL_I18N.refresh() 추가
- `labs/common/i18n.js`

### 2026-12-06 08:03 · dff496d · 박찬우
가상실험: getDelta 클램프(0.05s) 8종 — 프레임 드롭 시 물리 순간이동 방지
- `labs/.DS_Store`
- `labs/chemistry/state/hydrogenbond.html`
- `labs/physics/.DS_Store`
- `labs/physics/electric/faraday.html`
- `labs/physics/electric/ohm.html`
- `labs/physics/electric/planck.html`
- `labs/physics/light/ropewaves.html`
- `labs/physics/light/stadium_led_board.html`
- … 외 2개 파일

### 2026-12-06 08:01 · 2b27e9c · 박찬우
가상실험 공통: 모바일 조절 패널 접기(🎛 실험 조절) + 상단 제목 2줄 줄바꿈으로 잘림 방지
- `labs/common/ui-layout.css`
- `labs/common/ui-layout.js`

### 2026-12-06 07:57 · 527e417 · 박찬우
점검 P0-1·P1-1: start 공개 개인정보 제거(noindex·이름 설정화) + 카탈로그 교실도구 22·우주 카드 이동
- `index.html`
- `robots.txt`
- `start/index.html`

### 2026-12-05 23:50 · 1897d6a · CHANEWW
phasechange: dismissible guide, SeoulNamsan labels and capsule sizing
- `labs/chemistry/state/phasechange.html`

### 2026-12-05 23:27 · 88e900f · CHANEWW
phasechange: keep state-info step after reveal-all
- `labs/chemistry/state/phasechange.html`

### 2026-12-05 23:23 · 3867830 · CHANEWW
phasechange: two-step state/example reveal and 2x labels for classroom TV
- `labs/chemistry/state/phasechange.html`

### 2026-12-05 23:02 · 7d03b9e · CHANEWW
Density Tower: hide a sample from the tray while it sits in the beaker
- `labs/chemistry/state/density_tower.html`

### 2026-12-05 22:57 · b2c72a1 · 박찬우
가상실험: 시약 스포이트 연출을 침전·질량보존·현미경·소화·암석에 확대 적용
- `labs/biology/energy/digestion.html`
- `labs/biology/reproduction/microscope_cells.html`
- `labs/chemistry/reaction/mass_conservation.html`
- `labs/chemistry/reaction/sediment.html`
- `labs/earthscience/geosphere/rock_cycle_minerals.html`

### 2026-12-05 22:55 · c1d018d · CHANEWW
Density Tower: direct 3D click-to-pour and calmer bench lighting; remove Density Tower 2 from catalogs
- `README.md`
- `index.html`
- `index_3d.html`
- `labs/chemistry/state/density_tower.html`
- `labs/chemistry/state/density_tower_2.html`
- `labs/chemistry/state/density_tower_2.webmanifest`
- `labs/common/i18n.js`

### 2026-12-05 22:43 · d71c9db · 박찬우
가상실험: 시약 투입 스포이트 연출 공용 모듈(reagent-fx.js) 추가, 중화·적정·혈액형·CSI에 적용
- `labs/biology/energy/blood_typing.html`
- `labs/chemistry/reaction/csi_mystery_substances.html`
- `labs/chemistry/reaction/neutralization.html`
- `labs/chemistry/reaction/neutralization_titration.html`
- `labs/common/i18n.js`
- `labs/common/reagent-fx.js`
- `sw.js`

### 2026-12-05 22:07 · 8bfb2e0 · CHANEWW
Add Density Tower 2 lab and register it in the 2D/3D catalogs, i18n and README
- `README.md`
- `index.html`
- `index_3d.html`
- `labs/chemistry/state/density_tower_2.html`
- `labs/chemistry/state/density_tower_2.webmanifest`
- `labs/common/i18n.js`
