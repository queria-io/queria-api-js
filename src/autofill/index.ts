// Suggestions for the company name and address fields of a form, from Queria's company-resolver and geocoder.
// Choosing a company fills the other fields of the same form by their class names.
// This module imports nothing, so a page that loads it from a CDN loads nothing else.

export type AutofillOptions = {
  /** Base URL of company-resolver */
  companyApi?: string;
  /** Base URL of the geocoder */
  geocoderApi?: string;
  /** How many suggestions to show (1 to 10) */
  limit?: number;
  /** Milliseconds to wait after the last key before asking */
  delay?: number;
  fetch?: typeof fetch;
};

export type Suggestion = { label: string; detail: string; fill: (signal: AbortSignal) => Promise<Fields> };

/** Values to put in the fields, by the field's name (its class is `queria-<name>`) */
export type Fields = Partial<Record<FieldName, string>>;

export const FIELDS = ["company", "corporate-number", "company-kana", "postal-code", "address", "invoice-number"] as const;
export type FieldName = (typeof FIELDS)[number];

type Company = { corporate_number: string; name: string; furigana?: string | null; prefecture?: string | null; city?: string | null };
type Reverse = Company & {
  street_number: string | null;
  invoice?: { registration_number: string; status: string } | null;
};
type Place = { address: string; level: string; postal_code: string | null };

const DEFAULTS = {
  companyApi: "https://company-resolver.queria.io",
  geocoderApi: "https://geocoder.queria.io",
  limit: 8,
  delay: 200,
};

const getJson = async <T>(f: typeof fetch, url: string, signal: AbortSignal): Promise<T> => {
  const res = await f(url, { signal });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
};

const url = (base: string, path: string, params: Record<string, string | number>) =>
  `${base}${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`;

/** 1020094 → 102-0094 */
export const postalCode = (code: string | null | undefined): string | undefined =>
  code ? `${code.slice(0, 3)}-${code.slice(3)}` : undefined;

/**
 * The fields a company fills: everything from its reverse lookup, and the postal code of its address from the geocoder.
 * A field the company has no value for is emptied, so that it never keeps the value of the company chosen before.
 */
export const companyFields = async (
  o: Required<AutofillOptions>,
  c: Company,
  signal: AbortSignal,
): Promise<Fields> => {
  const r = await getJson<Reverse>(o.fetch, url(o.companyApi, "/v1/reverse", { corporate_number: c.corporate_number }), signal);
  const address = [r.prefecture, r.city, r.street_number].map((s) => s ?? "").join("").normalize("NFKC");
  const geo = address
    ? await getJson<{ results: { codes?: { postal_code: string | null } }[] }>(
        o.fetch,
        url(o.geocoderApi, "/v1/forward", { address, include: "codes", limit: 1 }),
        signal,
      ).catch(() => null)
    : null;
  return {
    company: r.name,
    "corporate-number": r.corporate_number,
    "company-kana": r.furigana ?? "",
    address,
    "postal-code": postalCode(geo?.results?.[0]?.codes?.postal_code) ?? "",
    "invoice-number": r.invoice?.status === "registered" ? r.invoice.registration_number : "",
  };
};

export const companySuggestions = async (o: Required<AutofillOptions>, q: string, signal: AbortSignal): Promise<Suggestion[]> => {
  const { candidates } = await getJson<{ candidates: Company[] }>(o.fetch, url(o.companyApi, "/v1/autocomplete", { name: q, limit: o.limit }), signal);
  return candidates.map((c) => ({
    label: c.name,
    detail: [c.prefecture, c.city].map((s) => s ?? "").join(""),
    fill: (s) => companyFields(o, c, s),
  }));
};

export const addressSuggestions = async (o: Required<AutofillOptions>, q: string, signal: AbortSignal): Promise<Suggestion[]> => {
  const { results } = await getJson<{ results: Place[] }>(o.fetch, url(o.geocoderApi, "/v1/autocomplete", { address: q, limit: o.limit }), signal);
  return results.map((p) => ({
    label: p.address,
    detail: "",
    // A prefecture or a city has no postal code: empty the field rather than keep the one of the address before
    fill: async () => ({ address: p.address, "postal-code": postalCode(p.postal_code) ?? "" }),
  }));
};

const SOURCES = { company: companySuggestions, address: addressSuggestions } as const;
type Kind = keyof typeof SOURCES;

// Nodes are told apart by nodeType and localName, not instanceof: a document in another frame
// (autofill(iframe.contentDocument)) has its own HTMLInputElement and Document classes
const isNode = (x: unknown): x is Node => typeof x === "object" && x !== null && typeof (x as Node).nodeType === "number";
const isDocument = (x: Node): x is Document => x.nodeType === 9;
const isInput = (x: unknown): x is HTMLInputElement => isNode(x) && x.nodeType === 1 && (x as Element).localName === "input";

const kindOf = (el: unknown): Kind | null =>
  isInput(el) ? (el.classList.contains("queria-company") ? "company" : el.classList.contains("queria-address") ? "address" : null) : null;

/** The input events this module sends, so that filling a field does not ask for suggestions */
const ours = new WeakSet<Event>();

const send = (el: Element, type: string) => {
  const e = new (el.ownerDocument.defaultView?.Event ?? Event)(type, { bubbles: true });
  ours.add(e);
  el.dispatchEvent(e);
};

/** Set a field's value as typing would, so that frameworks that listen to input events see it */
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const view = el.ownerDocument.defaultView;
  const proto = el.localName === "textarea" ? view?.HTMLTextAreaElement.prototype : view?.HTMLInputElement.prototype;
  if (proto) Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  else el.value = value;
  send(el, "input");
  send(el, "change");
};

/** Put the values in the fields of the same form (or the page, outside a form), except the fields in `skip` */
export const fillFields = (from: Element, fields: Fields, skip: ReadonlySet<Element> = new Set()): void => {
  const scope = from.closest("form") ?? from.ownerDocument;
  Object.entries(fields).forEach(([name, value]) =>
    scope
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`input.queria-${name}, textarea.queria-${name}`)
      .forEach((el) => !skip.has(el) && setValue(el, value)),
  );
};

const STYLE = `.queria-autofill{position:absolute;z-index:2147483647;margin:0;padding:4px 0;list-style:none;background:#fff;color:#111;border:1px solid #ccc;border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,.12);font:14px/1.4 system-ui,sans-serif;max-height:320px;overflow:auto}
.queria-autofill li{padding:6px 10px;cursor:pointer}
.queria-autofill li[aria-selected=true]{background:#eef}
.queria-autofill small{display:block;color:#666;font-size:12px}`;

/** The documents given the style sheet as a constructed sheet */
const styled = new WeakSet<Document>();

const ensureStyle = (doc: Document) => {
  if (styled.has(doc) || doc.getElementById("queria-autofill-style")) return;
  const Sheet = doc.defaultView?.CSSStyleSheet;
  // A constructed sheet is not blocked by a Content Security Policy that forbids style elements
  if (Sheet && "adoptedStyleSheets" in doc) {
    const sheet = new Sheet();
    sheet.replaceSync(STYLE);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    styled.add(doc);
    return;
  }
  const style = doc.createElement("style");
  style.id = "queria-autofill-style";
  style.textContent = STYLE;
  doc.head.append(style);
};

/** Shared by every autofill() on the page, so that two of them never give two lists the same id */
let uid = 0;

type Open = { input: HTMLInputElement; list: HTMLUListElement; items: Suggestion[]; active: number };

/**
 * Show suggestions under every `input.queria-company` and `input.queria-address` in `root`, including inputs added later.
 * Returns a function that stops it.
 */
export const autofill = (root: Document | HTMLElement = document, options: AutofillOptions = {}): (() => void) => {
  // An option given as undefined keeps its default
  const given = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as AutofillOptions;
  const merged = { ...DEFAULTS, ...given };
  const o: Required<AutofillOptions> = {
    ...merged,
    // 1 to 10, as documented; a limit that is not a number keeps the default
    limit: Number.isNaN(Math.floor(merged.limit)) ? DEFAULTS.limit : Math.min(10, Math.max(1, Math.floor(merged.limit))),
    fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
  };
  const doc = isDocument(root) ? root : root.ownerDocument;
  ensureStyle(doc);
  let open: Open | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The suggestion request still waiting */
  let pending: AbortController | null = null;
  /** The lookups of the suggestion chosen last, and the input it was chosen in */
  let filling: { ac: AbortController; input: HTMLInputElement } | null = null;
  /** The fields typed in since the last choice: its lookups do not overwrite them */
  const typed = new Set<Element>();
  /** The id of each input's list, so that a page's own aria-controls never names our list */
  const ids = new WeakMap<HTMLInputElement, string>();

  const close = () => {
    open?.list.remove();
    open?.input.setAttribute("aria-expanded", "false");
    open?.input.removeAttribute("aria-activedescendant");
    open = null;
  };

  const highlight = (i: number) => {
    if (!open) return;
    open.active = i;
    [...open.list.children].forEach((li, j) => li.setAttribute("aria-selected", String(j === i)));
    const li = open.list.querySelectorAll("li")[i];
    if (li) {
      open.input.setAttribute("aria-activedescendant", li.id);
      // Scroll the list only: scrollIntoView would also scroll the page, and a page scroll closes the list
      const { list } = open;
      const top = li.offsetTop;
      const bottom = top + li.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    } else open.input.removeAttribute("aria-activedescendant");
  };

  const choose = (input: HTMLInputElement, s: Suggestion) => {
    close();
    // A suggestion request still waiting would reopen the list
    clearTimeout(timer);
    pending?.abort();
    filling?.ac.abort();
    const ac = new AbortController();
    filling = { ac, input };
    typed.clear();
    setValue(input, s.label);
    s.fill(ac.signal)
      .then((fields) => !ac.signal.aborted && fillFields(input, fields, typed))
      .catch(() => undefined);
  };

  const show = (input: HTMLInputElement, items: Suggestion[]) => {
    close();
    if (items.length === 0 || doc.activeElement !== input) return;
    const list = doc.createElement("ul");
    list.className = "queria-autofill";
    let id = ids.get(input);
    if (!id) ids.set(input, (id = `queria-autofill-${++uid}`));
    list.id = id;
    list.setAttribute("role", "listbox");
    // Keep the focus in the input when the list's scrollbar is pressed, or the list would close
    list.addEventListener("mousedown", (e) => e.preventDefault());
    items.forEach((s, i) => {
      const li = doc.createElement("li");
      li.id = `${list.id}-${i}`;
      li.setAttribute("role", "option");
      li.append(s.label);
      if (s.detail) li.append(Object.assign(doc.createElement("small"), { textContent: s.detail }));
      // mousedown, not click: the input would lose focus first and close the list
      li.addEventListener("mousedown", () => choose(input, s));
      list.append(li);
    });
    const r = input.getBoundingClientRect();
    // Set here, not only in the style sheet, so the list is placed under the input even where a
    // Content Security Policy blocks the style element
    Object.assign(list.style, { position: "absolute", zIndex: "2147483647", boxSizing: "border-box", left: "0px", top: "0px", minWidth: `${r.width}px` });
    // Inside a modal dialog or a popover (the top layer), a list outside it would be hidden behind it and not clickable
    (input.closest("dialog, [popover]") ?? doc.body).append(list);
    // Keep the list inside the window, or inside the dialog or popover it is in (which would clip it and scroll):
    // below the input when it fits there, else on the side with more room, no taller than that room
    const box = input.closest("dialog, [popover]")?.getBoundingClientRect();
    const view = doc.defaultView;
    const top = Math.max(box?.top ?? 0, 0);
    const bottom = Math.min(box?.bottom ?? Infinity, view?.innerHeight ?? Infinity);
    const below = bottom - r.bottom;
    const above = r.top - top;
    const height = list.getBoundingClientRect().height;
    const up = height > below && above > below;
    list.style.maxHeight = `${Math.max(0, Math.min(320, (up ? above : below) - 8))}px`;
    // Move the list by where it landed, whatever element it is positioned against
    const at = list.getBoundingClientRect();
    const y = up ? r.top - list.getBoundingClientRect().height : r.bottom;
    Object.assign(list.style, { left: `${r.left - at.left}px`, top: `${y - at.top}px` });
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "true");
    open = { input, list, items, active: -1 };
  };

  const ask = (input: HTMLInputElement, kind: Kind) => {
    clearTimeout(timer);
    pending?.abort();
    // Typing again in the field a suggestion was chosen in drops that choice's lookups;
    // typing in another field keeps them, and they leave that field as typed
    if (filling?.input === input) filling.ac.abort();
    const q = input.value.trim();
    if (q === "") return close();
    timer = setTimeout(() => {
      const ac = (pending = new AbortController());
      SOURCES[kind](o, q, ac.signal)
        .then((items) => !ac.signal.aborted && show(input, items))
        .catch(() => !ac.signal.aborted && close());
    }, o.delay);
  };

  const onInput = (e: Event) => {
    if (ours.has(e)) return;
    if (isNode(e.target) && e.target.nodeType === 1) typed.add(e.target as Element);
    const kind = kindOf(e.target);
    if (kind && isInput(e.target)) ask(e.target, kind);
  };

  const onFocus = (e: Event) => {
    if (!isInput(e.target) || !kindOf(e.target)) return;
    const input = e.target;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("autocomplete", "off");
  };

  const onKey = (e: KeyboardEvent) => {
    // Keys that pick and confirm an IME conversion (Japanese input) are not for the list
    if (e.isComposing || e.keyCode === 229) return;
    // Escape before the list has opened also stops the request that would open it
    if (!open && e.key === "Escape" && kindOf(e.target)) {
      clearTimeout(timer);
      pending?.abort();
      return;
    }
    if (!open || e.target !== open.input) return;
    const n = open.items.length;
    const chosen = open.items[open.active];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      highlight(e.key === "ArrowDown" ? (open.active + 1) % n : open.active <= 0 ? n - 1 : open.active - 1);
    } else if (e.key === "Enter" && chosen) {
      e.preventDefault();
      choose(open.input, chosen);
    } else if (e.key === "Escape") {
      // Escape closes only the list, not the modal dialog the input is in
      e.preventDefault();
      clearTimeout(timer);
      pending?.abort();
      close();
    }
  };

  const onBlur = (e: Event) => e.target === open?.input && close();
  // The list is placed under the input once, so close it when anything else scrolls or the window is resized
  // (an input scrolls its own text while it is typed in, which moves nothing)
  const onMove = (e: Event) =>
    open && e.target !== open.input && !(isNode(e.target) && open.list.contains(e.target)) && close();
  const view = doc.defaultView;

  root.addEventListener("input", onInput);
  root.addEventListener("focusin", onFocus);
  root.addEventListener("keydown", onKey as EventListener);
  root.addEventListener("focusout", onBlur);
  doc.addEventListener("scroll", onMove, true);
  view?.addEventListener("resize", onMove);
  return () => {
    close();
    clearTimeout(timer);
    pending?.abort();
    filling?.ac.abort();
    root.removeEventListener("input", onInput);
    root.removeEventListener("focusin", onFocus);
    root.removeEventListener("keydown", onKey as EventListener);
    root.removeEventListener("focusout", onBlur);
    doc.removeEventListener("scroll", onMove, true);
    view?.removeEventListener("resize", onMove);
  };
};
