/* 예전 /start/ 서비스 워커 정리용 — DASHBOARD 는 /dashboard/ 로 이사했습니다(2026-12-06).
   이미 설치된 예전 워커가 이 파일로 업데이트되면 캐시를 지우고 스스로 등록을 해제합니다. */
self.addEventListener('install', function(){ self.skipWaiting(); });
self.addEventListener('activate', function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k.indexOf('svl-start') === 0; }).map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.registration.unregister(); })
      .then(function(){ return self.clients.matchAll(); })
      .then(function(list){ list.forEach(function(c){ try{ c.navigate(c.url.replace('/start/', '/dashboard/')); }catch(err){} }); })
  );
});
