/* Science Virtual LAB 접속 통계 (공용)
   ──────────────────────────────────────────────────────────────
   · Cloudflare Web Analytics 비콘(beacon.min.js)을 한 번만 넣습니다.
   · 페이지를 열 때 1회, 경량 비콘을 svl-analytics Worker 로 보냅니다.
     (국가·경로·페이지 제목·기기 종류만. IP·쿠키·개인정보는 보내지도 저장하지도 않습니다.)
   · 대시보드(/dashboard/)·업무 도구(/desk/)·문서(/docs/)는 세지 않습니다.
   · 같은 페이지를 15초 안에 다시 열면 중복으로 보내지 않습니다.
   ────────────────────────────────────────────────────────────── */
(function () {
  var ENDPOINT = 'https://svl-analytics.lovesyat.workers.dev';
  var CF_BEACON_TOKEN = 'ff9296d9189b443bad932378cd148f3f';
  var SKIP = /^\/(dashboard|start|desk|docs|picklaude)(\/|$)/;

  try {
    if (location.protocol !== 'https:' && location.protocol !== 'http:') return;
    var host = location.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return;
    var path = location.pathname || '/';
    if (SKIP.test(path)) return;

    /* 1) Cloudflare Web Analytics */
    if (!document.querySelector('script[data-cf-beacon]')) {
      var s = document.createElement('script');
      s.defer = true;
      s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
      s.setAttribute('data-cf-beacon', JSON.stringify({ token: CF_BEACON_TOKEN, spa: false }));
      (document.head || document.documentElement).appendChild(s);
    }

    /* 2) 경량 접속 기록 */
    var now = Date.now();
    var key = 'svlA:' + path;
    try {
      var last = Number(sessionStorage.getItem(key)) || 0;
      if (last && now - last < 15000) return;
      sessionStorage.setItem(key, String(now));
    } catch (e) { /* 저장이 막혀 있으면 그냥 보냅니다 */ }

    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* 무시 */ }
    var payload = JSON.stringify({
      p: path,
      t: String(document.title || '').replace(/\s+/g, ' ').slice(0, 60),
      tz: tz
    });

    if (navigator.sendBeacon) {
      try {
        var blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
        if (navigator.sendBeacon(ENDPOINT + '/hit', blob)) return;
      } catch (e) { /* fetch 로 재시도 */ }
    }
    fetch(ENDPOINT + '/hit', {
      method: 'POST',
      body: payload,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      keepalive: true,
      mode: 'cors',
      credentials: 'omit'
    }).catch(function () {});
  } catch (e) { /* 통계 실패가 페이지를 막지 않게 */ }
})();
