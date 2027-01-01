/*
 * Laeuft im Browser neben der Seite (Service Worker) und macht sie ohne Internet nutzbar.
 * Mit Netz kommt alles frisch vom Server, nur ohne Netz aus dem Speicher.
 * stamp-web.sh traegt beim Veroeffentlichen die Version ein. Dadurch laedt der Browser alles neu in den Speicher.
 */
const VERSION = "lokal";
const CACHE = `pockettap-${VERSION}`;

/* Alle Dateien der Webseite, die Tests pruefen die Liste. Dazu kommt beim Einrichten die neueste Firmware. */
const FILES = [
  "", "app.webmanifest", "gestures.js", "icon-192.png", "icon-512.png", "icon-full.png", "icon.svg",
  "landing.css", "landing.js", "lang.js", "music.js", "offline.js",
  "einstellungen/", "einstellungen/app.js", "einstellungen/battery.js", "einstellungen/button.js",
  "einstellungen/chart.js", "einstellungen/log.js", "einstellungen/protocol.js", "einstellungen/releases.js",
  "einstellungen/style.css", "einstellungen/firmware/versions.json",
  "hilfe/", "hilfe/hilfe.css", "hilfe/hilfe.js", "hilfe/steps.js",
  "en/", "en/app.webmanifest", "en/help/", "en/settings/",
];

const address = (path) => new URL(path, self.registration.scope).href;

async function store(path) {
  const response = await fetch(new Request(address(path), { cache: "no-cache" }));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  await (await caches.open(CACHE)).put(address(path), response.clone());
  return response;
}

async function install() {
  await Promise.all(FILES.map(store));
  const releases = await (await store("einstellungen/firmware/versions.json")).json();
  const number = ({ version }) => version.split(".").reduce((sum, part) => sum * 1000 + Number(part), 0);
  const newest = releases.reduce((a, b) => (number(b) > number(a) ? b : a));
  await store(`einstellungen/firmware/pockettap-${newest.version}.bin`);
  await self.skipWaiting();
}

async function activate() {
  const old = (await caches.keys()).filter((name) => name !== CACHE);
  await Promise.all(old.map((name) => caches.delete(name)));
  await self.clients.claim();
}

async function answer(request) {
  const cache = await caches.open(CACHE);
  const page = request.url.split(/[?#]/)[0];
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok) await cache.put(page, response.clone()).catch(() => {}); /* Speicher voll: egal, wir sind online */
    return response;
  } catch (e) {
    const stored = await cache.match(page);
    if (stored) return stored;
    throw e;
  }
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("activate", (event) => event.waitUntil(activate()));
self.addEventListener("fetch", (event) => {
  const { method, url } = event.request;
  if (method === "GET" && url.startsWith(self.registration.scope)) event.respondWith(answer(event.request));
});
