import { useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { api } from "./api";
import {
  BookIcon, CardIcon, ChevronRightIcon, CloseIcon, GearIcon, HomeIcon, LogOutIcon, MenuIcon, MoonIcon, ShieldIcon, SunIcon, UsersIcon,
} from "./icons";
import { useOnline } from "./online";
import { AuditPage } from "./pages/AuditPage";
import { CashbookPage } from "./pages/CashbookPage";
import { CheckInPage } from "./pages/CheckInPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { PendingPage } from "./pages/PendingPage";
import { RegisterPage } from "./pages/RegisterPage";
import { AccountsPage } from "./pages/setup/AccountsPage";
import { PlansPage } from "./pages/setup/PlansPage";
import { RoomTypesPage } from "./pages/setup/RoomTypesPage";
import { RoomsPage } from "./pages/setup/RoomsPage";
import { SettingsPage } from "./pages/setup/SettingsPage";
import { UsersPage } from "./pages/setup/UsersPage";
import { StayPage } from "./pages/StayPage";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { useIsMobile } from "./useIsMobile";
import { SheetHandle } from "./SheetHandle";
import { Loading } from "./ui";

export function App() {
  const { me, loading } = useSession();
  if (loading) return <Loading />;
  if (!me) return <LoginPage />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="check-in/:roomId" element={<CheckInPage />} />
        <Route path="stays/:stayId" element={<StayPage />} />
        <Route path="pending" element={<PendingPage />} />
        <Route path="cashbook" element={<CashbookPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="setup/plans" element={<PlansPage />} />
        <Route path="setup/room-types" element={<RoomTypesPage />} />
        <Route path="setup/rooms" element={<RoomsPage />} />
        <Route path="setup/users" element={<UsersPage />} />
        <Route path="setup/settings" element={<SettingsPage />} />
        <Route path="setup/accounts" element={<AccountsPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/* ---- How this works ----
   Layout: the frame around every page (redesign, 2026-12-05).
   - Laptop and tablet (768px and wider): a fixed sidebar on the left, the page on the right.
   - Phone (below 768px; mobile design, 2026-12-05): a tab bar at the bottom (Rooms, Balances,
     Guests, Cashbook, Audit; each only with its permission) replaces the sidebar. The sidebar still
     exists as a panel over the page for the Setup pages, the theme and Log out: pages with the new
     phone header open it from the round user button (they send the "open-menu" event); pages not
     yet redesigned for phones keep the slim top bar with a menu button. Choosing a page closes it.
   - The Rooms page and the Guest register use the full width; other pages keep a 1100px column.
   - The pending-balances count in the sidebar is reloaded whenever the page changes (only for
     users who can see bills, folio.view).
   ---- end ---- */
function Layout() {
  const { can } = useSession();
  const online = useOnline();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const canSeeBills = can("folio.view");
  const mobile = useIsMobile();

  // A page's own header (e.g. the user button on the phone Rooms page) opens the menu panel.
  useEffect(() => {
    const open = () => setMenuOpen(true);
    window.addEventListener("open-menu", open);
    return () => window.removeEventListener("open-menu", open);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    if (!canSeeBills) return;
    api.get<unknown[]>("/stays/pending-balances", { limit: 200 })
      .then((list) => setPending(list.length))
      .catch(() => undefined);  // the badge is a hint; the Pending page shows any real error
  }, [pathname, canSeeBills]);

  return (
    <div className="app shell">
      {/* On a phone the menu is the profile sheet instead of the slide-in sidebar. */}
      <Sidebar pending={pending} open={menuOpen && !mobile} onClose={() => setMenuOpen(false)} />
      {mobile && menuOpen && <ProfileSheet onClose={() => setMenuOpen(false)} />}
      <div className="shell-main">
        {!online && <div className="offline-banner">You're offline. Actions are disabled until the connection is back.</div>}
        {/* Pages with their own phone header (the Rooms page so far) don't need this bar. */}
        <header className={`mobile-bar ${hasPhoneHeader(pathname) ? "has-own-header" : ""}`}>
          <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><MenuIcon size={22} /></button>
          <span className="brand-name">FrontdeskInn</span>
        </header>
        {/* key: a new <main> per page, so the page-enter animation (styles.css) runs on every page change. */}
        <main key={pathname} className={`page-enter ${pathname === "/" || pathname === "/register" ? "wide" : ""}`}>
          <Outlet />
        </main>
        {/* The stay page has its own fixed bottom bar (Take payment / Check out) on a phone. */}
        {!hidesTabsOnPhone(pathname) && <BottomNav pending={pending} />}
      </div>
    </div>
  );
}

/* ---- How this works ----
   ProfileSheet: the phone menu (mobile design, 2026-12-05), opened from the round user initial or
   the ☰ button. A sheet from the bottom with a drag handle (drag it down, or tap outside, to close;
   no ✕, owner 2026-12-06): the user's initial, name and role;
   the Light | Dark switch; one list with Dashboard (on Setup pages only) and the Setup pages this
   user may open (no heading; left out when empty); and Log out. Choosing a page closes it (the frame closes the
   menu on every page change).
   ---- end ---- */
function ProfileSheet({ onClose }: { onClose: () => void }) {
  const { me, logout } = useSession();
  const { theme, setTheme } = useTheme();
  const setup = useSetupItems();
  const onSetupPage = useLocation().pathname.startsWith("/setup/");
  const roleLabel = (me?.role_code ?? "").replace("_", " ");
  return (
    <div className="sheet-backdrop profile-backdrop" onClick={onClose}>
      <div className="sheet profile-sheet" role="dialog" aria-label="Profile and settings" onClick={(e) => e.stopPropagation()}>
        <SheetHandle onClose={onClose} />
        <div className="ps-user">
          <span className="avatar ps-avatar">{(me?.name ?? "?").charAt(0).toUpperCase()}</span>
          <div className="side-user-text">
            <strong>{me?.name}</strong>
            <span className="muted">{roleLabel.charAt(0).toUpperCase() + roleLabel.slice(1)}</span>
          </div>
        </div>
        <div className="ps-label">Theme</div>
        <div className="segmented ps-theme" role="group" aria-label="Theme">
          <button className={theme === "light" ? "on" : ""} aria-pressed={theme === "light"} onClick={() => setTheme("light")}>
            <SunIcon size={16} /> Light
          </button>
          <button className={theme === "dark" ? "on" : ""} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
            <MoonIcon size={16} /> Dark
          </button>
        </div>
        {/* One list (owner, 2026-12-06): Dashboard first, only on the Setup pages (they have no tab
            bar on a phone; elsewhere the tab bar has Rooms), then the Setup pages this user may open. */}
        {(onSetupPage || setup.length > 0) && (
          <nav className="ps-list">
            {onSetupPage && <NavLink to="/" end>Dashboard<ChevronRightIcon size={16} /></NavLink>}
            {setup.map(([to, label]) => <NavLink key={to} to={to}>{label}<ChevronRightIcon size={16} /></NavLink>)}
          </nav>
        )}
        <button className="ps-logout" onClick={logout}><LogOutIcon size={16} /> Log out</button>
      </div>
    </div>
  );
}

// Pages whose phone design has its own header (PhoneHeader: Rooms, Balances, Cashbook, Guests; a stay and check-in: "‹ Rooms").
function hasPhoneHeader(pathname: string): boolean {
  return ["/", "/pending", "/cashbook", "/register", "/audit"].includes(pathname) || pathname.startsWith("/stays/")
    || pathname.startsWith("/check-in/") || PHONE_SETUP_PAGES.includes(pathname);
}

// Setup pages with a phone design: title + user initial header, often a fixed bottom button, no tab bar.
const PHONE_SETUP_PAGES = ["/setup/users", "/setup/room-types", "/setup/plans", "/setup/accounts", "/setup/settings", "/setup/rooms"];

// Pages whose phone design has no tab bar (a stay has Take payment / Check out at the bottom;
// check-in has Cancel / Check in).
function hidesTabsOnPhone(pathname: string): boolean {
  return pathname.startsWith("/stays/") || pathname.startsWith("/check-in/") || PHONE_SETUP_PAGES.includes(pathname);
}

/* ---- How this works ----
   BottomNav: the phone tab bar (shown only below 768px, see styles.css). Rooms always; Balances
   (with the red count of pending balances), Guests (the guest register), Cashbook and Audit each
   only with their permission. The tab you are on gets a tinted pill behind its icon.
   ---- end ---- */
function BottomNav({ pending }: { pending: number }) {
  const { can } = useSession();
  return (
    <nav className="bottom-nav" aria-label="Main">
      <NavLink to="/" end><span className="bn-icon"><HomeIcon size={20} /></span>Rooms</NavLink>
      {can("folio.view") && (
        <NavLink to="/pending">
          <span className="bn-icon"><CardIcon size={20} />{pending > 0 && <span className="bn-badge">{pending}</span>}</span>
          Balances
        </NavLink>
      )}
      {can("stay.view") && <NavLink to="/register"><span className="bn-icon"><UsersIcon size={20} /></span>Guests</NavLink>}
      {can("cashbook.view") && <NavLink to="/cashbook"><span className="bn-icon"><BookIcon size={20} /></span>Cashbook</NavLink>}
      {can("audit.view") && <NavLink to="/audit"><span className="bn-icon"><ShieldIcon size={20} /></span>Audit</NavLink>}
    </nav>
  );
}

/* ---- How this works ----
   Sidebar: logo, the main pages (each shown only with its permission), the Setup pages, and at
   the bottom the user, the Light | Dark switch and Log out. The page you are on is highlighted
   (NavLink adds "active"). On a phone it slides in over the page; the dark backdrop closes it.
   ---- end ---- */
// The Setup pages this user may open (sidebar on laptop, profile sheet on phone).
function useSetupItems(): [string, string][] {
  const { can } = useSession();
  const items: [string, string, boolean][] = [
    ["/setup/plans", "Stay plans", can("inventory.manage")],
    ["/setup/room-types", "Room types & rates", can("inventory.manage")],
    ["/setup/rooms", "Rooms", can("inventory.manage")],
    ["/setup/users", "Users", can("user.manage")],
    ["/setup/accounts", "Accounts & payment methods", can("cashbook.record")],
    ["/setup/settings", "Settings", can("settings.manage")],
  ];
  return items.filter(([, , allowed]) => allowed).map(([to, label]) => [to, label]);
}

function Sidebar({ pending, open, onClose }: { pending: number; open: boolean; onClose: () => void }) {
  const { me, can, logout } = useSession();
  const { theme, setTheme } = useTheme();
  const visibleSetup = useSetupItems();
  const roleLabel = (me?.role_code ?? "").replace("_", " ");
  const setupTag = me?.role_code === "tenant_admin" ? "Admin" : me?.role_code === "manager" ? "Manager" : "";

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} />}
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="brand">
          <span className="brand-logo">F</span>
          <span className="brand-name">FrontdeskInn</span>
          <button className="icon-btn sidebar-close" onClick={onClose} aria-label="Close menu"><CloseIcon /></button>
        </div>

        <nav className="side-nav">
          <NavLink to="/" end><HomeIcon /> Rooms</NavLink>
          {can("folio.view") && (
            <NavLink to="/pending">
              <CardIcon /> Pending balances
              {pending > 0 && <span className="count-badge">{pending}</span>}
            </NavLink>
          )}
          {can("stay.view") && <NavLink to="/register"><UsersIcon /> Guest register</NavLink>}
          {can("cashbook.view") && <NavLink to="/cashbook"><BookIcon /> Cashbook</NavLink>}
          {can("audit.view") && <NavLink to="/audit"><ShieldIcon /> Audit trail</NavLink>}
        </nav>

        {visibleSetup.length > 0 && (
          <div className="side-setup">
            <div className="side-setup-head">
              <GearIcon /> <span>Setup</span>
              {setupTag && <span className="side-tag">{setupTag}</span>}
            </div>
            <nav className="side-subnav">
              {visibleSetup.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
            </nav>
          </div>
        )}

        <div className="side-foot">
          <div className="side-user">
            <span className="avatar">{(me?.name ?? "?").charAt(0).toUpperCase()}</span>
            <div className="side-user-text">
              <strong>{me?.name}</strong>
              <span className="muted">{roleLabel.charAt(0).toUpperCase() + roleLabel.slice(1)}</span>
            </div>
          </div>
          <div className="segmented theme-switch" role="group" aria-label="Theme">
            <button className={theme === "light" ? "on" : ""} aria-pressed={theme === "light"}
                    onClick={() => setTheme("light")}><SunIcon size={15} /> Light</button>
            <button className={theme === "dark" ? "on" : ""} aria-pressed={theme === "dark"}
                    onClick={() => setTheme("dark")}><MoonIcon size={15} /> Dark</button>
          </div>
          <button className="logout" onClick={logout}><LogOutIcon /> Log out</button>
        </div>
      </aside>
    </>
  );
}
