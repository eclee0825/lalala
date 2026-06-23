/**
 * MyStock Lab — Service Worker
 * - 앱 셸(HTML/CSS/JS) 캐시 → 오프라인 시 로드
 * - API 요청은 캐시 안 함 (항상 네트워크)
 */

const CACHE_NAME = 'mystocklab-v1'

// 설치 시 앱 셸 미리 캐시
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll([
        '/',
        '/index.html',
      ])
    ).then(() => self.skipWaiting())
  )
})

// 구버전 캐시 삭제
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  )
})

// 요청 처리
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)

  // API 요청 → 항상 네트워크 (캐시 안 함)
  if (url.pathname.startsWith('/api/')) return

  // 네비게이션 요청 (페이지 이동) → 캐시 우선, 실패 시 /index.html
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() =>
        caches.match('/index.html')
      )
    )
    return
  }

  // 정적 자산 → Stale-While-Revalidate 전략
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request)
      const fetchPromise = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            cache.put(event.request, res.clone())
          }
          return res
        })
        .catch(() => cached)
      return cached ?? fetchPromise
    })
  )
})
