import { useRef } from "react";

/* ---- How this works ----
   SheetHandle: the little dash at the top of a phone bottom sheet (owner, 2026-12-06: "let the dash
   stay so the user can drag it ... to close"; the ✕ is removed on phones).
   - Put it as the first child of the sheet. Its touch area is the whole top strip, not just the dash.
   - Dragging DOWN moves the sheet with the finger. Letting go after more than 100px, or with a quick
     flick down, slides the sheet out and then calls onClose. Letting go earlier springs it back.
   - Dragging UP only gives a little (the sheet is already fully open) and springs back.
   - Works with finger, pen and mouse (pointer events). The page itself never scrolls while dragging
     the strip (touch-action: none in styles.css).
   ---- end ---- */
export function SheetHandle({ onClose }: { onClose: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; lastY: number; lastT: number; speed: number } | null>(null);

  const sheet = () => strip.current?.closest<HTMLElement>(".sheet, .m-sheet, .dlg") ?? null;
  const move = (dy: number) => {
    const el = sheet();
    if (!el) return;
    // Down follows the finger; up is damped to a small stretch.
    const y = dy >= 0 ? dy : -Math.min(24, Math.sqrt(-dy) * 3);
    el.style.transition = "none";
    el.style.animation = "none";
    el.style.transform = `translateY(${y}px)`;
  };
  const settle = (close: boolean) => {
    const el = sheet();
    if (!el) return;
    el.style.transition = "transform 0.2s ease-out";
    el.style.transform = close ? "translateY(100%)" : "translateY(0)";
    if (close) window.setTimeout(onClose, 180);
  };

  return (
    <div ref={strip} className="sheet-grip" aria-hidden="true"
         onPointerDown={(e) => {
           try {
             strip.current?.setPointerCapture(e.pointerId); // keep getting moves if the finger leaves the strip
           } catch {
             // not available for this pointer: the drag still works while over the strip
           }
           drag.current = { startY: e.clientY, lastY: e.clientY, lastT: e.timeStamp, speed: 0 };
         }}
         onPointerMove={(e) => {
           const d = drag.current;
           if (!d) return;
           const dt = Math.max(1, e.timeStamp - d.lastT);
           d.speed = (e.clientY - d.lastY) / dt; // px per ms, + is downwards
           d.lastY = e.clientY;
           d.lastT = e.timeStamp;
           move(e.clientY - d.startY);
         }}
         onPointerUp={(e) => {
           const d = drag.current;
           drag.current = null;
           if (!d) return;
           const dy = e.clientY - d.startY;
           settle(dy > 100 || (dy > 20 && d.speed > 0.6));
         }}
         onPointerCancel={() => { drag.current = null; settle(false); }}>
      <span className="sheet-handle" />
    </div>
  );
}
