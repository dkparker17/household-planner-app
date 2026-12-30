// Shows a clear message when the planner is opened without a connection.
// It never stores anything, so nothing from the planner stays on the device after signing out.
// To remove it one day, replace this file with one that unregisters itself. Deleting it isn't enough.

const NO_CONNECTION = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f3e9dc">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1c1511">
<title>No connection</title>
<style>
  :root { color-scheme: light dark; }
  body { box-sizing: border-box; min-height: 100svh; margin: 0; padding: 1.25rem; display: grid; place-content: center; text-align: center;
    font: 1rem/1.5 system-ui, sans-serif; background: light-dark(#f3e9dc, #1c1511); color: light-dark(#241d16, #f6efe6); }
  h1 { margin: 0; font-size: 1.875rem; line-height: 1.2; }
  p { max-width: 22rem; margin: 0.75rem auto 1.5rem; text-wrap: balance; }
  button { min-height: 2.75rem; padding: 0 1.5rem; border: 0; border-radius: 999px; font: inherit; font-weight: 500; cursor: pointer;
    background: light-dark(#241d16, #f6efe6); color: light-dark(#fffaf3, #241d16); justify-self: center; }
</style>
</head>
<body>
<h1>No connection</h1>
<p>The planner can’t be reached. It opens by itself once you’re back online. Everything you saved is safe.</p>
<button type="button" onclick="location.reload()">Try again</button>
<script>addEventListener("online", () => location.reload());</script>
</body>
</html>`;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  // Preloading lets the page request start without waiting for this script to wake up.
  event.waitUntil(Promise.all([self.registration.navigationPreload?.enable(), self.clients.claim()]));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Only opening a page. Sign-in, saving and everything else go straight to the network.
  if (request.mode !== "navigate" || request.method !== "GET" || new URL(request.url).pathname.startsWith("/api/")) return;
  event.respondWith(open(event));
});

async function open(event) {
  try {
    return (await event.preloadResponse) ?? (await fetch(event.request));
  } catch {
    return new Response(NO_CONNECTION, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
}
