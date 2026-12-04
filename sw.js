/* =========================================================
 * sw.js — PWA 離線快取管理（Service Worker）
 * 採「網路優先、斷網讀快取」策略：
 * 有網路時永遠抓最新版程式；斷網時自動改用本機快取，
 * 讓閃卡、單字庫、已匯入題庫與本機 MP3 答案卡離線也能開啟。
 * ========================================================= */

const CACHE_NAME = 'toeic900-cache-v24';

// 需要預先快取的核心靜態檔案清單（使用相對路徑以相容 GitHub Pages 子目錄）
const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './db.js',
  './vocab.js',
  './flashcard.js',
  './exam.js',
  './stats.js',
  './skimming.js',
  './dictation.js',
  './placement.js',
  './app.js',
  './vocab-data.csv',
  './questionsets/index.json',
  './questionsets/part5_set01.json',
  './questionsets/part6_set01.json',
  './questionsets/part7_double_set01.json',
  './questionsets/part7_triple_set01.json',
  './questionsets/part7_single_set01.json',
  './questionsets/part2_set01.json',
  './questionsets/part3_set01.json',
  './questionsets/part4_set01.json',
  './questionsets/part1_set01.json',
  './images/p1s1_01.jpg',
  './images/p1s1_02.jpg',
  './images/p1s1_03.jpg',
  './images/p1s1_04.jpg',
  './images/p1s1_05.jpg',
  './images/p1s1_06.jpg',
  './questionsets/dictation_set01.json',
  './questionsets/skimming-data.json',
  './questionsets/placement.json'
];

// 安裝事件：預先快取核心檔案
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // 逐一快取，避免開發階段部分檔案尚未建立時整體失敗
      return Promise.allSettled(
        CORE_ASSETS.map((url) => cache.add(url).catch(() => null))
      );
    })
  );
  self.skipWaiting();
});

// 啟用事件：清除舊版本快取
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// 攔截請求：同源 GET 請求採網路優先，失敗則回傳快取
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // 帶有 ?gas=（專屬設定連結）的請求不進快取，避免同步網址留在快取紀錄裡
  if (url.searchParams.has('gas')) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // 成功取得回應時順手更新快取
        if (response && response.status === 200) {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cloned));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
