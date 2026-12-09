/// <reference lib="webworker" />
// The service worker: the app itself is stored at install, so it opens offline.
// API calls always go to the computer, except course files the learner downloaded.
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { FILES_CACHE } from './files-cache';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Every app page is index.html; /api/ is never answered with it.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }));

// Course files: the downloaded copy if there is one, otherwise the computer. Nothing is cached here.
registerRoute(
  ({ url, request }) => request.method === 'GET' && url.origin === self.location.origin && url.pathname.startsWith('/api/files/'),
  async ({ request }) => {
    // The download code itself always wants the computer's current copy.
    if (request.headers.has('x-lyceum-download')) return fetch(request);
    const hit = await (await caches.open(FILES_CACHE)).match(request);
    return hit ?? fetch(request);
  },
);

// A new version waits until the learner chooses to reload (never in the middle of a test).
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});
