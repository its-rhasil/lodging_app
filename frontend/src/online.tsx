import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

// Offline safeguard (plan.md Day 4): when the browser is offline, a banner shows and every
// action button is disabled, so nobody believes a payment was saved when it wasn't.
//
// Not on the development server (owner, 2026-11-29): `npm run dev` talks to a backend and a
// database on this same machine, which work without internet, but the browser still reports
// "offline" when there's no Wi-Fi. import.meta.env.DEV is true only under `npm run dev`; the
// production build (what Cloudflare serves) is false, so the safeguard always runs there and
// there's nothing to switch back before pushing.
const GUARD_ACTIVE = !import.meta.env.DEV;
const OnlineContext = createContext(true);

export function OnlineProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(GUARD_ACTIVE ? navigator.onLine : true);
  useEffect(() => {
    if (!GUARD_ACTIVE) return;
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return <OnlineContext.Provider value={online}>{children}</OnlineContext.Provider>;
}

export function useOnline(): boolean {
  return useContext(OnlineContext);
}
