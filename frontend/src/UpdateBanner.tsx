import { useEffect, useRef } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

/* ---- How this works ----
   "Update available" banner (owner, 2026-11-30). Staff no longer have to reload by hand after a push.
   - The app is installed as a PWA: a service worker keeps a copy of the app's files on the device.
     After a push, the device fetches the new copy in the background, but it does NOT switch to it on
     its own (registerType "prompt" in vite.config.ts). Switching by itself would reload the page and
     could wipe a half-filled check-in or payment form.
   - Instead this banner appears at the top: "A new version of the app is ready." Pressing
     "Update now" switches to the new version and reloads the page once. Until then the old version keeps
     working normally, and closing and reopening the app also picks up the new one.
   - How the device notices a push: the browser checks on every app open; on top of that we check
     every minute (owner, 2026-11-30: the bar should show soon after a push) and whenever the app
     comes back to the screen (e.g. the tablet wakes up), but only when online and only while the
     app is on screen: a hidden tab or a sleeping tablet skips the minute checks, then checks once
     the moment it is back on screen (owner, 2026-11-30). A check downloads
     only the small sw.js file (a few KB) and never touches the API or the database. Cloudflare
     needs about 1-2 minutes to build after a push, so the bar shows about 1-3 minutes after it.
     API data is never cached, so money figures are always live either way.
   - Under `npm run dev` there is no service worker, so the banner never shows there.
   ---- end ---- */
const CHECK_EVERY_MS = 60 * 1000;

export function UpdateBanner() {
  const reg = useRef<ServiceWorkerRegistration | null>(null);
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, r) {
      reg.current = r ?? null;
    },
  });

  useEffect(() => {
    const check = () => {
      if (!reg.current) return;
      if (!navigator.onLine) return;
      if (document.visibilityState !== "visible") return;
      reg.current.update().catch(() => {});
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!needRefresh) return null;
  return (
    <div className="update-banner">
      <span>A new version of the app is ready.</span>
      <button className="small" onClick={() => updateServiceWorker(true)}>Update now</button>
    </div>
  );
}
