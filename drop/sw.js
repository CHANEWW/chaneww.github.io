/* 1초 전송함 (drop/) — 앱 셸 서비스 워커
   · Network-First: 온라인일 때는 항상 새 파일을 먼저 받는다.
   · 오프라인일 때만 캐시로 연다. Worker(전송함 서버) 응답은 캐시하지 않는다.
   · /drop/ 범위에서만 동작한다. */
var CACHE_NAME = 'svl-drop-v2';
var SHELL = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.webmanifest',
    '../icon-192.png',
    '../icon-512.png',
    '../apple-touch-icon.png',
    '../labs/common/qr-modal.css',
    '../labs/common/qr-modal.js',
    '../labs/common/lib/qrcode.min.js'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(function (cache) {
                return Promise.all(SHELL.map(function (url) {
                    return cache.add(new Request(url, { cache: 'reload' })).catch(function () { });
                }));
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

    event.respondWith(
        fetch(req)
            .then(function (res) {
                if (res && res.ok) {
                    var copy = res.clone();
                    caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); }).catch(function () { });
                }
                return res;
            })
            .catch(function () {
                return caches.match(req).then(function (hit) {
                    if (hit) return hit;
                    if (req.mode === 'navigate') return caches.match('./index.html');
                    return new Response('', { status: 504, statusText: 'offline' });
                });
            })
    );
});
