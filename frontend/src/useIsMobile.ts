import { useEffect, useState } from "react";

/* ---- How this works ----
   useIsMobile: true on a phone-sized screen (below 768px wide), false on tablets and laptops
   (owner, 2026-12-05: tablets use the laptop layout for now). Pages use it where the phone design
   is built differently, not just rearranged. It updates when the window is resized or the phone
   is turned. The same 767px value is used by the @media rules in styles.css; change both together
   (e.g. when a separate tablet layout is added).
   ---- end ---- */
export const MOBILE_MAX_WIDTH = 767;
const QUERY = `(max-width: ${MOBILE_MAX_WIDTH}px)`;

export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const list = window.matchMedia(QUERY);
    const update = () => setMobile(list.matches);
    list.addEventListener("change", update);
    update();
    return () => list.removeEventListener("change", update);
  }, []);
  return mobile;
}
