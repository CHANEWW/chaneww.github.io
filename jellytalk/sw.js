/* 젤리톡 (JellyTalk) — 앱 셸 서비스 워커
   · Network-First: 온라인일 때는 항상 새 파일을 먼저 받는다(업데이트가 바로 반영).
   · 오프라인일 때만 캐시로 연다. Worker(KV) 응답은 캐시하지 않는다.
   · /jellytalk/ 범위에서만 동작한다(예전 /desk/ 주소는 여기로 이동한다). */
var CACHE_NAME = 'jellytalk-v1';
var SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  '../desk/icon.png',
  '../desk/icon-192.png',
  '../desk/icon-512.png',
  '../desk/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) {
        return Promise.all(SHELL.map(function (url) { return cache.add(url).catch(function () {}); }));
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/jellytalk/') !== 0) return;

  event.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      })
      .catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (hit) {
          return hit || caches.match('./index.html');
        });
      })
  );
});
