// =====================================================================
//  Desplegables con estilo propio (cristal). El <select> nativo sigue
//  existiendo oculto y sincronizado, así que el resto de la app y los
//  formularios funcionan igual: leen .value y escuchan "change".
//  En el móvil se abre como hoja desde abajo; en pantallas anchas, como panel.
// =====================================================================

let decorate = () => null;            // (select, option) → color del punto, o null
export function setSelectDecorator(fn) { decorate = fn; }

const canPopover = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;
const narrow = matchMedia("(max-width: 599px)");
let open = null;                       // { s, root, close }

// Cuando el código cambia .value o .selectedIndex, se actualiza el botón
for (const prop of ["value", "selectedIndex"]) {
  const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
  Object.defineProperty(HTMLSelectElement.prototype, prop, {
    configurable: true, enumerable: d.enumerable, get() { return d.get.call(this); },
    set(v) { d.set.call(this, v); this._xs?.refresh(); },
  });
}

function labelOf(s) {
  if (s.getAttribute("aria-label")) return s.getAttribute("aria-label");
  const l = s.closest("label");
  if (!l) return "";
  for (const n of l.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return n.textContent.trim();
  return l.querySelector("span:not(.xs-label)")?.textContent.trim() || "";
}
function dot(color) { const i = document.createElement("i"); i.className = "xs-dot"; i.style.background = color; return i; }

function enhance(s) {
  if (s._xs || s.multiple || s.closest(".xs-skip")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "xs-btn" + (s.closest(".mini-select") ? " xs-mini" : "");
  btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-expanded", "false");
  const lab = document.createElement("span"); lab.className = "xs-label";
  const chev = document.createElement("span"); chev.className = "xs-chev"; chev.setAttribute("aria-hidden", "true");
  btn.append(lab, chev);
  s.classList.add("xs-native"); s.tabIndex = -1; s.setAttribute("aria-hidden", "true");
  s.after(btn);
  const refresh = () => {
    const o = s.options[s.selectedIndex];
    lab.replaceChildren();
    const c = o && decorate(s, o);
    if (c) lab.append(dot(c));
    lab.append(document.createTextNode(o ? o.textContent : "—"));
    btn.setAttribute("aria-label", `${labelOf(s) || "Opción"}: ${o ? o.textContent : "sin elegir"}`);
    btn.disabled = s.disabled;
  };
  s._xs = { refresh, btn };
  new MutationObserver(refresh).observe(s, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "label"] });
  s.addEventListener("change", refresh);
  s.form?.addEventListener("reset", () => setTimeout(refresh, 0));
  btn.addEventListener("click", () => (open?.s === s ? close() : show(s)));
  btn.addEventListener("keydown", (e) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(s); }
  });
  refresh();
}

function pick(s, value) {
  if (s.value !== value) {
    s.value = value;
    s.dispatchEvent(new Event("input", { bubbles: true }));
    s.dispatchEvent(new Event("change", { bubbles: true }));
  }
  close(true);
}

function show(s) {
  close();
  const btn = s._xs.btn, sheet = narrow.matches;
  const root = document.createElement("div");
  root.className = "xs-root" + (sheet ? " sheet" : "");
  if (canPopover) root.popover = "manual";
  const panel = document.createElement("div");
  panel.className = "xs-panel";
  panel.setAttribute("role", "listbox");
  const title = labelOf(s);
  if (sheet) {
    const head = document.createElement("div"); head.className = "xs-head";
    head.append(Object.assign(document.createElement("span"), { className: "xs-grip" }),
                Object.assign(document.createElement("strong"), { textContent: title || "Elige una opción" }));
    panel.append(head);
  }
  if (title) panel.setAttribute("aria-label", title);
  const list = document.createElement("div"); list.className = "xs-list";
  const items = [];
  const addOpt = (o) => {
    if (o.hidden) return;
    const it = document.createElement("button");
    it.type = "button"; it.className = "xs-opt"; it.setAttribute("role", "option");
    const sel = o.value === s.value && o.index === s.selectedIndex;
    it.setAttribute("aria-selected", String(sel));
    if (sel) it.classList.add("on");
    const c = decorate(s, o);
    if (c) it.append(dot(c));
    it.append(Object.assign(document.createElement("span"), { className: "xs-text", textContent: o.textContent }));
    it.append(Object.assign(document.createElement("span"), { className: "xs-check", textContent: sel ? "✓" : "" }));
    it.disabled = o.disabled;
    it.addEventListener("click", () => pick(s, o.value));
    items.push(it); list.append(it);
  };
  for (const ch of s.children) {
    if (ch.tagName === "OPTGROUP") {
      if (!ch.children.length) continue;
      list.append(Object.assign(document.createElement("div"), { className: "xs-group", textContent: ch.label }));
      [...ch.children].forEach(addOpt);
    } else addOpt(ch);
  }
  panel.append(list);
  const backdrop = document.createElement("div"); backdrop.className = "xs-backdrop";
  backdrop.addEventListener("pointerdown", (e) => { e.preventDefault(); close(true); });
  root.append(backdrop, panel);

  // Un diálogo modal abierto vuelve inactivo todo lo que está fuera de él:
  // el panel se coloca dentro del diálogo (la Popover API lo sigue sacando por encima)
  const host = btn.closest("dialog[open]") || document.body;
  host.append(root);
  if (canPopover) root.showPopover();

  if (!sheet) {
    const r = btn.getBoundingClientRect();
    const w = Math.max(r.width, 220);
    panel.style.width = w + "px";
    panel.style.left = Math.min(Math.max(8, r.left), innerWidth - w - 8) + "px";
    const below = innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 240 && above > below;
    panel.style.maxHeight = Math.min(360, up ? above : below) + "px";
    if (up) { panel.style.bottom = (innerHeight - r.top + 6) + "px"; panel.classList.add("up"); }
    else panel.style.top = (r.bottom + 6) + "px";
  }
  btn.setAttribute("aria-expanded", "true"); btn.classList.add("open");
  const cur = items.find((i) => i.classList.contains("on")) || items[0];
  if (cur) list.scrollTop = Math.max(0, cur.offsetTop - list.clientHeight / 2 + cur.offsetHeight / 2);
  cur?.focus({ preventScroll: true });

  const onKey = (e) => {
    const i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[Math.max(0, i - 1)]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === "Tab") { e.preventDefault(); close(true); }
    else if (e.key.length === 1 && /\S/.test(e.key)) {     // saltar por la primera letra
      const k = e.key.toLowerCase(), from = i + 1;
      const hit = [...items.slice(from), ...items.slice(0, from)].find((x) => x.textContent.trim().toLowerCase().startsWith(k));
      hit?.focus();
    }
  };
  root.addEventListener("keydown", onKey, true);
  // en modo panel se cierra si el campo se desplaza (no por pequeños ajustes del navegador al abrir)
  const r0 = btn.getBoundingClientRect();
  const onWin = () => { if (sheet) return; const r = btn.getBoundingClientRect(); if (Math.abs(r.top - r0.top) > 6 || Math.abs(r.left - r0.left) > 6) close(); };
  addEventListener("resize", onWin);
  const scrollers = [];
  for (let p = btn.parentElement; p; p = p.parentElement) { p.addEventListener("scroll", onWin, { passive: true }); scrollers.push(p); }
  addEventListener("scroll", onWin, { passive: true });

  open = { s, root, close: (refocus) => {
    removeEventListener("resize", onWin); removeEventListener("scroll", onWin);
    scrollers.forEach((p) => p.removeEventListener("scroll", onWin));
    btn.setAttribute("aria-expanded", "false"); btn.classList.remove("open");
    root.classList.add("closing");
    const done = () => { try { if (canPopover) root.hidePopover(); } catch {} root.remove(); };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) done(); else setTimeout(done, 160);
    if (refocus) btn.focus({ preventScroll: true });
  } };
}
function close(refocus) { if (!open) return; const o = open; open = null; o.close(refocus); }

export function enhanceSelects(root = document) {
  root.querySelectorAll("select").forEach(enhance);
}
// Los desplegables que se crean más tarde (pantallas, formularios de edición…) también se mejoran
new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.tagName === "SELECT") enhance(n); else if (n.querySelector) n.querySelectorAll("select").forEach(enhance);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
enhanceSelects();
