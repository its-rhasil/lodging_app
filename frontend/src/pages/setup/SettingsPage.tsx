import { useState, type FormEvent } from "react";
import { api } from "../../api";
import { LockIcon } from "../../icons";
import { useSession } from "../../session";
import { SetupPhoneHead } from "../../PhoneHeader";
import { ActionButton, ErrorBox, Loading } from "../../ui";
import { useIsMobile } from "../../useIsMobile";

// The browser's lists of timezones and currencies (for the dropdowns). Older browsers without
// this list fall back to just the current value.
function supported(kind: "timeZone" | "currency"): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  try {
    return intl.supportedValuesOf ? intl.supportedValuesOf(kind) : [];
  } catch {
    return [];
  }
}

/* ---- How this works ----
   Settings (redesign, 2026-12-05): the lodge-wide settings, same request as before (PATCH
   /settings), in two sections:
   - Region: timezone and currency, picked from dropdowns (the browser's own lists; the current value
     is always listed).
   - Check-in rules: how far back staff may date a check-in without a manager (minutes), and the
     billing mode, which is locked (rolling 24 hours is the only mode in the beta).
   "Discard changes" puts back the saved values; Save sends them and reloads the app's settings.
   ---- end ---- */
export function SettingsPage() {
  const { settings, reloadSettings } = useSession();
  const [timezone, setTimezone] = useState(settings?.timezone ?? "");
  const [currency, setCurrency] = useState(settings?.currency ?? "");
  const [backdateWindow, setBackdateWindow] = useState(String(settings?.max_backdate_minutes ?? 120));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const mobile = useIsMobile();

  if (!settings) return <Loading />;

  const withCurrent = (list: string[], value: string) => (list.includes(value) || !value ? list : [value, ...list]);
  const timezones = withCurrent(supported("timeZone"), timezone);
  const currencies = withCurrent(supported("currency"), currency);

  const discard = () => {
    setTimezone(settings.timezone);
    setCurrency(settings.currency);
    setBackdateWindow(String(settings.max_backdate_minutes));
    setError(null);
    setSaved(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await api.patch("/settings", { timezone, currency, max_backdate_minutes: Number(backdateWindow) });
      await reloadSettings();
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={`setup-page ${mobile ? "su-mobile" : ""}`} onSubmit={submit}>
      {/* Phone (mobile design, 2026-12-06): title + user initial; the sections stack; Discard and
          Save stay fixed at the bottom. */}
      {mobile ? <SetupPhoneHead title="Settings" subtitle="Applies to the whole lodge" /> : (
        <div className="su-head">
          <div>
            <h1>Settings</h1>
            <p className="muted">Applies to the whole lodge</p>
          </div>
        </div>
      )}

      <section className="su-card st-section">
        <div>
          <h2>Region</h2>
          <p className="muted">Used for every date, time and amount the app shows.</p>
        </div>
        <div className="st-fields">
          <label>Timezone
            <select value={timezone} onChange={(e) => setTimezone(e.target.value)} required data-error="Choose a timezone">
              {timezones.length === 0 && <option value={timezone}>{timezone}</option>}
              {timezones.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
            </select>
            <span className="st-help">e.g. Asia/Kolkata</span>
          </label>
          <label>Currency
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} required data-error="Choose a currency">
              {currencies.length === 0 && <option value={currency}>{currency}</option>}
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
      </section>

      <section className="su-card st-section">
        <div>
          <h2>Check-in rules</h2>
          <p className="muted">What staff can do without asking a manager.</p>
        </div>
        <div className="st-fields">
          <label>Backdating allowed without a manager
            <span className="st-suffix">
              <input type="number" min={0} max={1440} value={backdateWindow}
                     onChange={(e) => setBackdateWindow(e.target.value)} required data-error="Enter the number of minutes" />
              <span>minutes</span>
            </span>
            <span className="st-help">Dating a check-in further back needs a manager, or the stay.backdate permission.</span>
          </label>
          <label>Billing
            <span className="st-locked"><LockIcon size={15} /> Rolling 24 hours from check-in</span>
            <span className="st-help">The only mode in the beta.</span>
          </label>
        </div>
      </section>

      <ErrorBox error={error} />
      {saved && <span className="su-info">Saved.</span>}
      <div className={mobile ? "m-bottom-bar m-bar-two" : "row end"}>
        <button type="button" className="su-outline" onClick={discard}>{mobile ? "Discard" : "Discard changes"}</button>
        <ActionButton type="submit" className="su-fill" disabled={busy}>{busy ? "Saving…" : "Save"}</ActionButton>
      </div>
    </form>
  );
}
