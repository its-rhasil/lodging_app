import type { ReactNode } from "react";
import { useSession } from "./session";

/* ---- How this works ----
   PhoneHeader: the top of a main page on a phone (mobile design, 2026-12-05): "FrontdeskInn" small,
   the page title large, any extra round buttons the page passes in (e.g. Refresh on Rooms), and the
   round user initial. The initial opens the menu panel (Setup pages, theme, Log out) by sending the
   "open-menu" event that the app frame (App.tsx) listens for.
   Pages using it are listed in hasPhoneHeader() in App.tsx, so the slim ☰ bar isn't shown twice.
   ---- end ---- */
export function PhoneHeader({ title, children }: { title: string; children?: ReactNode }) {
  const { me } = useSession();
  return (
    <div className="m-head">
      <div>
        <span className="m-brand">FrontdeskInn</span>
        <h1>{title}</h1>
      </div>
      {children}
      <button className="m-round m-avatar" onClick={() => window.dispatchEvent(new Event("open-menu"))}
              aria-label="Menu">{(me?.name ?? "?").charAt(0).toUpperCase()}</button>
    </div>
  );
}

/* ---- How this works ----
   SetupPhoneHead: the top of a Setup page on a phone (owner, 2026-12-06): the page title with a
   one-line description below it, and the round user initial at the top right, which opens the
   profile sheet (theme, Dashboard, the Setup pages, Log out).
   ---- end ---- */
export function SetupPhoneHead({ title, subtitle }: { title: string; subtitle?: string }) {
  const { me } = useSession();
  return (
    <div className="su-phone-head">
      <div className="su-phone-top">
        <h1>{title}</h1>
        <button className="m-round m-avatar" onClick={() => window.dispatchEvent(new Event("open-menu"))}
                aria-label="Menu">{(me?.name ?? "?").charAt(0).toUpperCase()}</button>
      </div>
      {subtitle && <p className="muted">{subtitle}</p>}
    </div>
  );
}
