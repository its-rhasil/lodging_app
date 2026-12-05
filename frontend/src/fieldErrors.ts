/* ---- How this works ----
   Field messages (owner, 2026-12-06): instead of the browser's "Please fill out this field" bubble,
   a missed or wrong field gets a red border and a red line under it, e.g. "Enter a stay plan name".
   Works for every form in the app without changing each one:
   - The browser still checks the fields (required, min, max, email, ...) when a form is sent. For
     each wrong field it fires an "invalid" event; we stop its bubble and instead mark the field.
   - The message: the field's own data-error="..." when it has one (written for the important
     fields), else one made from the problem and the field's label ("Enter the amount", "Choose the
     method", "Enter 0.01 or more", "Enter a valid email address...").
   - The red line is drawn by CSS from a data-field-error attribute on the field's label (or its
     box), so React's own page elements are never moved or added to.
   - The first wrong field of the form gets the focus. A mark disappears as soon as the field is
     right again (after typing, choosing or tapping).
   installFieldErrors() runs once at start-up (main.tsx).
   ---- end ---- */

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const marked = new Map<Field, { host: Element; box: Element }>();

// The words of the field's label, without "(optional)"-style notes, in lower case.
function fieldName(el: Field): string {
  let text = "";
  const label = el.closest("label");
  if (label) {
    for (const node of Array.from(label.childNodes)) {
      if (node === el || node.contains(el)) break;
      if (node instanceof Element && node.querySelector("input, select, textarea")) break;
      text += node.textContent ?? "";
    }
  }
  if (!text.trim()) text = el.getAttribute("aria-label") ?? ("placeholder" in el ? el.placeholder : "") ?? "";
  return text.replace(/\(.*?\)/g, "").replace(/[:?]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function messageFor(el: Field): string {
  const v = el.validity;
  if (v.customError) return el.validationMessage;
  const own = el.dataset.error;
  if (v.valueMissing) {
    if (own) return own;
    const name = fieldName(el);
    if (!name) return "Fill in this field";
    return el instanceof HTMLSelectElement ? `Choose the ${name}` : `Enter the ${name}`;
  }
  if (el instanceof HTMLInputElement) {
    if (v.typeMismatch && el.type === "email") return "Enter a valid email address, like name@example.com";
    if (v.badInput) return el.type === "number" ? "Enter a number" : "Check this value";
    if (v.rangeUnderflow) return Number(el.min) === 0.01 ? "Enter an amount above 0" : `Enter ${el.min} or more`;
    if (v.rangeOverflow) return `Enter ${el.max} or less`;
    if (v.stepMismatch) return el.step === "0.01" ? "Use at most 2 decimal places" : "Enter a whole number";
    if (v.tooShort) return `Use at least ${el.minLength} characters`;
    if (v.patternMismatch) return el.title || "Check the format";
  }
  if (v.tooLong) return `Use at most ${(el as HTMLInputElement).maxLength} characters`;
  return own || el.validationMessage;
}

function clear(el: Field) {
  const mark = marked.get(el);
  if (!mark) return;
  marked.delete(el);
  // Another wrong field may share the same label (date + time): keep its message.
  const other = Array.from(marked.entries()).find(([, m]) => m.host === mark.host);
  if (other) mark.host.setAttribute("data-field-error", messageFor(other[0]));
  else mark.host.removeAttribute("data-field-error");
  if (!Array.from(marked.values()).some((m) => m.box === mark.box)) mark.box.classList.remove("field-invalid");
}

function recheck() {
  for (const el of Array.from(marked.keys())) {
    if (!el.isConnected || el.validity.valid || el.disabled) clear(el);
  }
}

export function installFieldErrors() {
  document.addEventListener("invalid", (e) => {
    const el = e.target as Field;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
    e.preventDefault(); // no browser bubble
    const host = el.closest("label, .ci-field, [data-field]") ?? el.parentElement ?? el;
    const box = el.closest(".dt-pick, .tf-box, .tf-phone, .stepper, .ci-prefix, .chip-row") ?? el;
    const already = Array.from(marked.entries()).find(([f, m]) => m.host === host && f !== el);
    marked.set(el, { host, box });
    if (!already) host.setAttribute("data-field-error", messageFor(el));
    box.classList.add("field-invalid");
    // The first wrong field of the form: bring it into view and put the cursor there.
    const first = el.form?.querySelector(":invalid");
    if (first === el) {
      host.scrollIntoView({ block: "nearest" });
      el.focus({ preventScroll: true });
    }
  }, true);

  // Typing, choosing or tapping (e.g. a chip) may fix a field: check the marked ones after it.
  for (const type of ["input", "change", "click"]) {
    document.addEventListener(type, () => window.setTimeout(recheck, 0), true);
  }
}
