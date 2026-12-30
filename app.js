// Librería de Supabase alojada dentro de la propia app (vendor/supabase), sin depender de servidores externos
const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { parseOrderText, distribute, suggestCategory, pdfToText } from "./pedido.js";
import { setSelectDecorator, enhanceSelects } from "./select.js";

// Se lee la dirección ANTES de crear el cliente, porque supabase-js limpia el enlace al procesarlo
const URLH = new URLSearchParams(location.hash.slice(1)), URLQ = new URLSearchParams(location.search);
let recovering = URLH.get("type") === "recovery" || URLQ.get("type") === "recovery";   // viene del email de "olvidé la contraseña"
const linkError = URLH.get("error_code") || URLQ.get("error_code") || URLH.get("error_description") || URLQ.get("error_description");

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, experimental: { passkey: true } },
});

// Paleta categórica (validada para daltonismo); en modo oscuro se usa el paso oscuro del mismo tono
const PALETTE = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];
const DARK = { "#2a78d6": "#3987e5", "#eb6834": "#d95926", "#1baf7a": "#199e70", "#eda100": "#c98500",
               "#e87ba4": "#d55181", "#008300": "#0ca30c", "#6250d6": "#9085e9", "#e34948": "#e66767" };
const darkMq = matchMedia("(prefers-color-scheme: dark)");
const getTheme = () => { try { return localStorage.getItem("tema") || "auto"; } catch { return "auto"; } };
const isDark = () => { const t = getTheme(); return t === "dark" || (t !== "light" && darkMq.matches); };
const col = (hex) => (isDark() ? DARK[hex?.toLowerCase()] || hex : hex) || "#a8a29e";
function applyTheme(t) {
  try { t === "auto" ? localStorage.removeItem("tema") : localStorage.setItem("tema", t); } catch {}
  if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  // barra de estado del móvil a juego con el tema elegido
  const light = document.getElementById("tc-light"), dark = document.getElementById("tc-dark");
  if (light && dark) {
    const forced = t === "auto" ? null : t === "dark" ? "#252a34" : "#eaeaea";
    light.content = forced || "#eaeaea"; dark.content = forced || "#252a34";
  }
}
const UNIT = { weekly: ["semana", "semanas"], monthly: ["mes", "meses"], yearly: ["año", "años"] };

const app = document.getElementById("app");
const S = { user: null, household: null, members: [], categories: [], month: firstOfMonth(new Date()),
            tx: [], view: "main", catKind: "expense", q: "", fcat: "", searchRows: null,
            tags: [], rules: [], templates: [], recurring: [], alertKeys: null };

// ---------- utilidades ----------
const eur = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const eur0 = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const fmt = (c) => eur.format(c / 100);
const fmt0 = (c) => eur0.format(Math.round(c / 100));
const monthFmt = new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric" });
const monShort = new Intl.DateTimeFormat("es-ES", { month: "short" });
const dayFmt = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });
const dayFmtY = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortFmt = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" });
const shortFmtY = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric" });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function firstOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
const parseDate = (s) => new Date(s + "T00:00");
const shortDate = (s) => { const d = parseDate(s); return (d.getFullYear() === new Date().getFullYear() ? shortFmt : shortFmtY).format(d); };
function parseCents(str) {
  const m = String(str).trim().replace(/\s|€/g, "").match(/^(\d{1,7})(?:[.,](\d{1,2}))?$/);
  if (!m) return null;
  const c = Number(m[1]) * 100 + Number((m[2] || "0").padEnd(2, "0"));
  return c > 0 ? c : null;
}
const centsToInput = (c) => (c / 100).toFixed(2).replace(".", ",").replace(/,00$/, "");
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "style") Object.assign(n.style, v);
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "aria") for (const [a, b] of Object.entries(v)) n.setAttribute(`aria-${a}`, b);
    else n[k] = v;
  }
  n.append(...kids.filter((k) => k != null));
  return n;
}
const SVGNS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}
const mount = (id) => app.replaceChildren(document.getElementById(id).content.cloneNode(true));
const $ = (s) => app.querySelector(s);
const byId = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
let toastT;
function toast(msg) {
  const t = byId("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3400);
}
const nameOf = (uid) => S.members.find((m) => m.user_id === uid)?.display_name ?? "—";
const catOf = (id) => S.categories.find((c) => c.id === id);
const tagOf = (id) => S.tags.find((t) => t.id === id);
// Punto de color en los desplegables de categorías y etiquetas
setSelectDecorator((sel, o) => {
  try {
    const v = o.value || "";
    const c = catOf(v); if (c) return col(c.color);
    if (v.startsWith("tag:")) { const g = tagOf(v.slice(4)); if (g) return col(g.color); }
  } catch {}
  return null;
});
enhanceSelects();
const norm = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const isTagFilter = () => S.fcat.startsWith("tag:");
const sameMonth = (a, b) => a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
// Regla más específica (patrón más largo) cuyo texto aparece en el concepto
function matchRule(desc) {
  const d = norm(desc); if (d.length < 2) return null;
  return S.rules.filter((r) => d.includes(norm(r.pattern)) && catOf(r.category_id) && !catOf(r.category_id).archived)
    .sort((a, b) => norm(b.pattern).length - norm(a.pattern).length)[0] || null;
}
function check({ data, error }) { if (error) throw error; return data; }
async function busy(scope, fn) {
  const btns = scope.querySelectorAll("button"); btns.forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { toast(friendly(e)); console.error(e); }
  finally { btns.forEach((b) => (b.disabled = false)); }
}
function friendly(e) {
  const m = e?.message || String(e || "Algo ha fallado");
  if (/Invalid login/i.test(m)) return "Email o contraseña incorrectos";
  if (/Email not confirmed|email_not_confirmed/i.test(m)) return "Confirma tu email antes de entrar";
  if (/already registered/i.test(m)) return "Ese email ya tiene cuenta";
  if (/categories_name_uq|duplicate/i.test(m)) return "Ya existe una categoría con ese nombre";
  if (/NotAllowedError|cancel|aborted|timed out/i.test(m)) return "Se canceló la verificación";
  if (/passkey|webauthn/i.test(m) && /disabled|not enabled|not supported|unsupported|feature/i.test(m))
    return "Face ID / huella aún no está activado en Supabase";
  if (/rate limit|too many|security purposes/i.test(m)) return "Demasiados intentos: espera unos minutos y vuelve a probar";
  if (/should be different|same_password/i.test(m)) return "La nueva contraseña debe ser distinta de la anterior";
  if (/weak|at least/i.test(m)) return "Contraseña demasiado débil";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Sin conexión";
  return m;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const canPasskey = () => !!window.PublicKeyCredential;

// Fechas de repetición (igual que PostgreSQL: el 31 cae el último día en meses cortos)
function stepDate(startIso, freq, every, k) {
  const [y, m, d] = startIso.split("-").map(Number);
  if (freq === "weekly") return iso(new Date(y, m - 1, d + 7 * every * k));
  const months = (freq === "monthly" ? every : 12 * every) * k;
  const tm = m - 1 + months, ty = y + Math.floor(tm / 12), mm = ((tm % 12) + 12) % 12;
  return iso(new Date(ty, mm, Math.min(d, new Date(ty, mm + 1, 0).getDate())));
}
const hhmm = (t) => String(t || "").slice(0, 5);
const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const freqLabel = (f, n) => n === 1 ? `Cada ${UNIT[f][0]}` : `Cada ${n} ${UNIT[f][1]}`;

// ---------- arranque y navegación ----------
sb.auth.onAuthStateChange((evt, session) => {
  // Enlace de "He olvidado la contraseña": se muestra la pantalla de nueva contraseña y nada más,
  // aunque supabase-js avise también de que ya hay sesión (INITIAL_SESSION / SIGNED_IN llegan antes).
  if (evt === "PASSWORD_RECOVERY" || (recovering && session?.user)) {
    recovering = true;
    S.user = session.user; app.dataset.ready = "1";
    if (S.view !== "reset") { S.view = "reset"; setTimeout(showReset, 0); }
    return;
  }
  if (S.view === "reset") return;
  const uid = session?.user?.id ?? null;
  if (uid === (S.user?.id ?? null) && app.dataset.ready) return;
  app.dataset.ready = "1";
  S.user = session?.user ?? null;
  if (!S.user) stopRealtime();
  setTimeout(() => route().catch((e) => toast(friendly(e))), 0);
});

async function route() {
  if (recovering || S.view === "reset") return;     // no tapar la pantalla de nueva contraseña
  if (!S.user) return showAuth();
  const members = check(await sb.from("household_members").select("user_id, display_name, home_layout"));
  if (recovering || S.view === "reset") return;
  if (!members.length) return showOnboard();
  S.members = members;
  S.household = check(await sb.from("households").select("id, name, invite_code, balance_alert_cents, budget_alert_pct").single());
  await sb.rpc("run_recurring");        // genera los periódicos que tocaban
  await loadRefs();
  if (recovering || S.view === "reset") return;
  startRealtime();
  S.view === "settings" ? showSettings() : showMain();
}
async function loadRefs() {
  const [c, t, r, p] = await Promise.all([
    sb.from("categories").select("id, kind, name, color, archived, monthly_budget_cents").order("created_at"),
    sb.from("tags").select("id, name, color").order("name"),
    sb.from("rules").select("id, pattern, category_id").order("created_at"),
    sb.from("templates").select("id, kind, category_id, amount_cents, description, tag_ids").order("created_at"),
  ]);
  S.categories = check(c); S.tags = check(t); S.rules = check(r); S.templates = check(p);
}
async function loadCategories() {
  S.categories = check(await sb.from("categories").select("id, kind, name, color, archived, monthly_budget_cents").order("created_at"));
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && S.household && S.view === "main" && !byId("tx-dialog").open) {
    sb.rpc("run_recurring").then(refresh);
  }
});
darkMq.addEventListener("change", () => { if (getTheme() !== "auto") return; S.view === "main" ? renderAll() : S.view === "settings" && renderCats(); });
applyTheme(getTheme());
if (linkError) {
  history.replaceState(null, "", location.pathname);
  recovering = false;
  setTimeout(() => toast(/expired|invalid|otp/i.test(linkError)
    ? "El enlace ha caducado o ya se usó. Pide otro con «¿Has olvidado la contraseña?»"
    : "No se pudo usar el enlace del email. Pide otro."), 600);
}

// ---------- tiempo real ----------
let rt = null;
const rtRefresh = debounce(() => { if (S.view === "main" && !byId("tx-dialog").open) refresh(); }, 400);
function startRealtime() {
  if (rt || !S.household) return;
  const filter = `household_id=eq.${S.household.id}`;
  rt = sb.channel(`hogar-${S.household.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "transactions", filter }, rtRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "categories", filter }, async () => {
      await loadCategories();
      if (S.view === "main") renderAll(); else if (S.view === "settings") renderCats();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "recurring", filter }, () => {
      if (S.view === "settings") renderRecurring(); else rtRefresh();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "tags", filter }, refsChanged)
    .on("postgres_changes", { event: "*", schema: "public", table: "rules", filter }, refsChanged)
    .on("postgres_changes", { event: "*", schema: "public", table: "templates", filter }, refsChanged)
    .subscribe((status) => { const l = byId("live"); if (l) l.hidden = status !== "SUBSCRIBED"; S.live = status === "SUBSCRIBED"; });
}
const refsChanged = debounce(async () => {
  await loadRefs();
  if (S.view === "main") renderAll(); else if (S.view === "settings") { renderCats(); renderTags(); renderRules(); renderTemplates(); }
}, 300);
function stopRealtime() { if (rt) { sb.removeChannel(rt); rt = null; S.live = false; } }

// ---------- login ----------
function showAuth() {
  S.view = "auth"; mount("tpl-auth"); setDock(S.view);
  const f = $("#auth-form");
  const creds = () => ({ email: f.email.value.trim(), password: f.password.value });
  f.addEventListener("submit", (e) => { e.preventDefault(); busy(f, async () => check(await sb.auth.signInWithPassword(creds()))); });
  $("#btn-signup").addEventListener("click", () => {
    if (!f.reportValidity()) return;
    busy(f, async () => {
      const d = check(await sb.auth.signUp({ ...creds(), options: { emailRedirectTo: location.href.split("#")[0] } }));
      if (!d.session) toast("Te hemos enviado un email para confirmar la cuenta");
    });
  });
  if (canPasskey() && store.get("pk-has") === "1") {
    $("#btn-passkey").hidden = false; $("#passkey-or").hidden = false;
    f.querySelector("button.primary").classList.remove("primary");
  }
  $("#btn-forgot").addEventListener("click", () => {
    if (!f.email.value.trim() || !f.email.checkValidity()) { f.email.focus(); return toast("Escribe primero tu email"); }
    busy(f, async () => {
      check(await sb.auth.resetPasswordForEmail(f.email.value.trim(), { redirectTo: location.origin + location.pathname }));
      toast("Si ese email tiene cuenta, te llegará un enlace para cambiar la contraseña");
    });
  });
  $("#btn-passkey").addEventListener("click", (e) => busy(e.target.parentElement, async () => check(await sb.auth.signInWithPasskey())));
}

// ---------- nueva contraseña ----------
function showReset() {
  S.view = "reset"; mount("tpl-reset"); setDock(S.view);
  hideTip(); if (byId("tx-dialog").open) byId("tx-dialog").close();
  history.replaceState(null, "", location.pathname);   // quita el token de la barra de direcciones
  const f = $("#reset-form");
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    if (f.p1.value !== f.p2.value) return toast("Las contraseñas no coinciden");
    busy(f, async () => {
      check(await sb.auth.updateUser({ password: f.p1.value }));
      recovering = false; S.view = "main";
      toast("Contraseña cambiada");
      await route();
    });
  });
}

// ---------- crear / unirse ----------
function showOnboard() {
  S.view = "onboard"; mount("tpl-onboard"); setDock(S.view);
  const cf = $("#create-form"), jf = $("#join-form");
  cf.addEventListener("submit", (e) => { e.preventDefault(); busy(cf, async () => {
    check(await sb.rpc("create_household", { p_name: cf.hname.value, p_display_name: cf.dname.value })); await route(); }); });
  jf.addEventListener("submit", (e) => { e.preventDefault(); busy(jf, async () => {
    check(await sb.rpc("join_household", { p_code: jf.code.value, p_display_name: jf.dname.value })); await route(); }); });
  $("#btn-logout").addEventListener("click", () => sb.auth.signOut());
}

// ---------- pantalla principal ----------
// ---------- menú inferior: Inicio · Gráficos · Ajustes, con el botón + al lado ----------
S.page = "home";
const dock = byId("dock");
function setDock(view) {
  dock.hidden = !(view === "main" || view === "settings");
  const cur = view === "settings" ? "settings" : S.page;
  dock.querySelectorAll(".tab").forEach((b) => { const on = b.dataset.tab === cur; b.classList.toggle("on", on); b.setAttribute("aria-current", on ? "page" : "false"); });
  const i = ["home", "charts", "settings"].indexOf(cur);
  dock.querySelector(".tab-glow").style.transform = `translateX(${i * 100}%)`;
}
function goTab(tab) {
  if (editingHome) exitEdit(true);
  hideTip();
  if (tab === "settings") { if (S.view !== "settings") showSettings(); }
  else if (S.view !== "main" || S.page !== tab) { S.page = tab; showMain(); }
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
}
dock.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => goTab(b.dataset.tab)));
byId("fab").addEventListener("click", () => openTx());
// Desde un gráfico: ver los movimientos de una categoría en Inicio
function showCategoryMovements(id) {
  S.fcat = id; S.listExpanded = false;
  const scroll = () => setTimeout(() => $("#m-list")?.scrollIntoView({ behavior: "smooth", block: "start" }), 350);
  if (S.page !== "home" || S.view !== "main") { S.page = "home"; showMain(); setDock("main"); scroll(); return; }
  $("#fcat").value = id; renderList(); scroll();
}

function showMain() {
  S.view = "main"; mount("tpl-main");
  editingHome = false; draft = null;
  $("#h-name").textContent = S.household.name;
  $("#live").hidden = !S.live;
  if (S.members.length < 2) { $("#invite-banner").hidden = false; $("#invite-code").textContent = S.household.invite_code; }
  $("#m-prev").addEventListener("click", () => moveMonth(-1));
  $("#m-next").addEventListener("click", () => moveMonth(1));
  const charts = S.page === "charts";
  app.querySelector(".month").before(el("h1", { className: "page-title", textContent: charts ? "Gráficos" : "Inicio", hidden: !charts }));
  if (charts) { $("#invite-banner").remove(); $("#passkey-banner").remove(); }
  setDock("main");
  applyLayout();
  $("#btn-edit-home").addEventListener("click", () => editingHome ? exitEdit(true) : enterEdit());
  $("#edit-done").addEventListener("click", () => exitEdit(true));
  $("#edit-reset").addEventListener("click", () => { draft = { order: [...WIDGETS], hidden: new Set() }; reorderDom(); decorate(); });

  // búsqueda y filtro
  const q = $("#q"), fc = $("#fcat");
  q.value = S.q;
  fillCatFilter();
  fc.value = S.fcat;
  q.addEventListener("input", debounce(() => { S.q = q.value.trim(); S.listExpanded = false; runSearch(); }, 300));
  const lc = $("#list-count");
  lc.value = String(listCount());
  lc.addEventListener("change", () => setListCount(Number(lc.value)));
  fc.addEventListener("change", () => { S.fcat = fc.value; S.listExpanded = false; S.q || isTagFilter() ? runSearch() : renderList(); });

  offerPasskey();
  refresh();
}
function fillCatFilter() {
  const fc = $("#fcat"); if (!fc) return;
  const opts = [el("option", { value: "", textContent: "Todas" })];
  for (const [kind, label] of [["expense", "Gastos"], ["income", "Ingresos"]]) {
    const g = el("optgroup", { label });
    S.categories.filter((c) => c.kind === kind && !c.archived).forEach((c) => g.append(el("option", { value: c.id, textContent: c.name })));
    opts.push(g);
  }
  if (S.tags.length) {
    const g = el("optgroup", { label: "Etiquetas (todos los meses)" });
    S.tags.forEach((t) => g.append(el("option", { value: `tag:${t.id}`, textContent: `# ${t.name}` })));
    opts.push(g);
  }
  fc.replaceChildren(...opts);
  if (S.fcat && ![...fc.options].some((o) => o.value === S.fcat)) S.fcat = "";
  fc.value = S.fcat;
}
// ---------- widgets de la pantalla de inicio: orden y visibilidad por persona ----------
const WIDGETS = ["alerts", "kpis", "donut", "forecast", "budgets", "bars", "trend", "list"];
const onPage = (w) => (w.dataset.page || "home") === S.page;
let editingHome = false, draft = null;
function myLayout() {
  const l = S.members.find((m) => m.user_id === S.user.id)?.home_layout || {};
  const order = (l.order || []).filter((id) => WIDGETS.includes(id));
  // widgets nuevos (que aún no estaban en el orden guardado) entran en su posición por defecto
  WIDGETS.forEach((id, di) => {
    if (order.includes(id)) return;
    let pos = 0;
    for (let k = di - 1; k >= 0; k--) { const p = order.indexOf(WIDGETS[k]); if (p >= 0) { pos = p + 1; break; } }
    order.splice(pos, 0, id);
  });
  return { order, hidden: new Set((l.hidden || []).filter((id) => WIDGETS.includes(id))) };
}
const wbox = () => $("#widgets");
const widgetEl = (id) => wbox().querySelector(`[data-widget="${id}"]`);
function applyLayout() {
  const box = wbox(); if (!box) return;
  const L = myLayout();
  L.order.forEach((id) => box.append(widgetEl(id)));
  box.querySelectorAll("[data-widget]").forEach((w) => { w.classList.toggle("w-off", L.hidden.has(w.dataset.widget)); w.classList.toggle("w-other", !onPage(w)); });
}
function reorderDom() { draft.order.forEach((id) => wbox().append(widgetEl(id))); }
function enterEdit() {
  const L = myLayout();
  draft = { order: [...L.order], hidden: new Set(L.hidden) };
  editingHome = true;
  wbox().classList.add("editing"); $("#edit-bar").hidden = false; dock.hidden = true;
  $("#btn-edit-home").textContent = "Listo";
  hideTip();
  decorate();
  $("#edit-bar").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
async function exitEdit(save) {
  if (!editingHome) return;
  editingHome = false;
  const box = wbox();
  if (box) {
    box.classList.remove("editing");
    box.querySelectorAll(".w-tools").forEach((t) => t.remove());
    box.querySelectorAll("[data-widget]").forEach((w) => w.classList.remove("w-off-edit", "dragging"));
    $("#edit-bar").hidden = true; dock.hidden = false; $("#btn-edit-home").textContent = "Personalizar";
  }
  if (save && draft) {
    const me = S.members.find((m) => m.user_id === S.user.id);
    const layout = { ...(me.home_layout || {}), order: draft.order, hidden: [...draft.hidden] };
    const before = me.home_layout;
    me.home_layout = layout;
    applyLayout();
    const { error } = await sb.from("household_members").update({ home_layout: layout }).eq("user_id", S.user.id);
    if (error) { me.home_layout = before; applyLayout(); return toast(friendly(error)); }
    toast("Pantalla de inicio guardada");
  } else if (box) applyLayout();
  draft = null;
}
function decorate() {
  const box = wbox();
  box.querySelectorAll("[data-widget]").forEach((w) => {
    w.querySelector(".w-tools")?.remove();
    if (!onPage(w)) return;
    const id = w.dataset.widget, title = w.dataset.title, off = draft.hidden.has(id);
    w.classList.remove("w-off"); w.classList.toggle("w-off-edit", off);
    const handle = el("button", { type: "button", className: "w-handle", textContent: "⠿", title: "Arrastrar", aria: { label: `Mover ${title}` } });
    handle.addEventListener("pointerdown", (e) => startDrag(e, w, handle));
    handle.addEventListener("keydown", (e) => { if (e.key === "ArrowUp") { e.preventDefault(); moveW(id, -1); } if (e.key === "ArrowDown") { e.preventDefault(); moveW(id, 1); } });
    w.prepend(el("div", { className: "w-tools" },
      handle,
      el("span", { className: "w-name", textContent: title + (off ? " · oculta" : "") }),
      el("button", { type: "button", className: "w-btn", textContent: "↑", title: "Subir", aria: { label: `Subir ${title}` }, onclick: () => moveW(id, -1) }),
      el("button", { type: "button", className: "w-btn", textContent: "↓", title: "Bajar", aria: { label: `Bajar ${title}` }, onclick: () => moveW(id, 1) }),
      el("button", { type: "button", className: "w-btn eye", textContent: off ? "Mostrar" : "Ocultar", aria: { pressed: off },
        onclick: () => { off ? draft.hidden.delete(id) : draft.hidden.add(id); decorate(); } })));
  });
}
function moveW(id, d) {
  const i = draft.order.indexOf(id);
  let j = i + d;
  while (j >= 0 && j < draft.order.length && !onPage(widgetEl(draft.order[j]))) j += d;   // salta las tarjetas de otra página
  if (j < 0 || j >= draft.order.length) return;
  [draft.order[i], draft.order[j]] = [draft.order[j], draft.order[i]];
  reorderDom();
  widgetEl(id).querySelector(d < 0 ? ".w-btn" : ".w-btn + .w-btn")?.focus();
}
// Arrastrar con el dedo o el ratón: la tarjeta sigue al puntero y las demás se apartan
function startDrag(e, w, handle) {
  e.preventDefault();
  const box = wbox();
  handle.setPointerCapture(e.pointerId);
  w.classList.add("dragging");
  let startY = e.clientY;
  const move = (ev) => {
    const y = ev.clientY;
    if (y < 70) window.scrollBy(0, -14); else if (y > innerHeight - 70) window.scrollBy(0, 14);
    const sib = (x, dir) => { do { x = dir > 0 ? x.nextElementSibling : x.previousElementSibling; } while (x && !onPage(x)); return x; };
    const next = sib(w, 1), prev = sib(w, -1);
    const before = w.offsetTop;
    if (next && y > next.getBoundingClientRect().top + next.offsetHeight / 2) box.insertBefore(next, w);
    else if (prev && y < prev.getBoundingClientRect().top + prev.offsetHeight / 2) box.insertBefore(w, prev);
    startY += w.offsetTop - before;
    w.style.transform = `translateY(${y - startY}px)`;
  };
  const up = () => {
    handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); handle.removeEventListener("pointercancel", up);
    w.style.transform = ""; w.classList.remove("dragging");
    draft.order = [...box.querySelectorAll("[data-widget]")].map((x) => x.dataset.widget);
  };
  handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", up); handle.addEventListener("pointercancel", up);
}

function moveMonth(n) { S.month = addMonths(S.month, n); S.listExpanded = false; refresh(); }

async function refresh() {
  if (S.view !== "main") return;
  $("#m-label").textContent = cap(monthFmt.format(S.month));
  const from = iso(S.month), to = iso(addMonths(S.month, 1));
  const [tx, trend, prev, rec] = await Promise.all([
    sb.from("transactions").select("id, kind, category_id, amount_cents, description, spent_on, recurring_id, created_by, tag_ids, receipt_path")
      .in("kind", ["expense", "income"])
      .gte("spent_on", from).lt("spent_on", to).order("spent_on", { ascending: false }).order("created_at", { ascending: false }),
    sb.rpc("month_totals", { p_end: from, p_months: 12 }),
    sb.rpc("category_totals", { p_from: iso(addMonths(S.month, -3)), p_to: from }),
    sameMonth(S.month, new Date())
      ? sb.from("recurring").select("id, kind, category_id, amount_cents, description, frequency, interval_count, start_date, end_date, next_date, run_time, occurrences, active").eq("active", true)
      : Promise.resolve({ data: [], error: null }),
  ]);
  try {
    S.tx = check(tx); S.trend = check(trend); S.prevCats = check(prev); S.recurring = check(rec);
    if (S.view === "main") renderAll();
  } catch (e) { toast(friendly(e)); }
}

function renderAll() {
  if (S.view !== "main" || !S.tx) return;
  const exp = S.tx.filter((t) => t.kind === "expense"), inc = S.tx.filter((t) => t.kind === "income");
  const sum = (a) => a.reduce((s, t) => s + t.amount_cents, 0);
  const tIn = sum(inc), tOut = sum(exp);
  $("#k-in").textContent = fmt(tIn); $("#k-out").textContent = fmt(tOut);
  $("#k-net").textContent = (tIn - tOut < 0 ? "−" : "") + fmt(Math.abs(tIn - tOut));
  const byCat = new Map();
  for (const t of exp) byCat.set(t.category_id, (byCat.get(t.category_id) || 0) + t.amount_cents);
  const fc = forecast(byCat, tIn);
  renderAlerts(byCat, fc, tIn, tOut);
  renderForecast(fc);
  renderBudgets(byCat, fc);
  renderChart(byCat, tOut);
  renderDonut(byCat, tOut);
  renderTrend();
  renderInsights(byCat, tOut);
  fillCatFilter();
  if (S.q || isTagFilter()) runSearch(); else renderList();
}

// ---------- previsión de fin de mes ----------
// Gastado + periódicos que faltan este mes + gasto variable estimado.
// El variable se estima por categoría combinando el ritmo de este mes con lo habitual en los 3 meses anteriores;
// los gastos puntuales grandes (p. ej. un hotel) y las categorías con un solo movimiento (p. ej. una factura)
// cuentan como gastados pero no se extrapolan.
function forecast(byCat, tIn) {
  const now = new Date();
  if (!sameMonth(S.month, now)) return null;
  const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), day = now.getDate(), left = dim - day;
  const today = iso(now), endEx = iso(addMonths(S.month, 1));
  const pend = [];
  for (const r of S.recurring || []) {
    for (let k = r.occurrences, n = 0; n < 40; k++, n++) {
      const d = stepDate(r.start_date, r.frequency, r.interval_count || 1, k);
      if (d >= endEx || (r.end_date && d > r.end_date)) break;
      if (d > today || (d === today && r.run_time && hhmm(r.run_time) > nowHHMM())) pend.push({ ...r, date: d });
    }
  }
  pend.sort((a, b) => a.date.localeCompare(b.date));
  const pendExp = pend.filter((p) => p.kind === "expense"), pendInc = pend.filter((p) => p.kind === "income");
  const sum = (a) => a.reduce((x, t) => x + t.amount_cents, 0);
  const exp = S.tx.filter((t) => t.kind === "expense");
  const variable = exp.filter((t) => !t.recurring_id);
  // umbral de "gasto puntual": más de 100 € y más de 3 veces la mediana de los gastos variables
  const amts = variable.map((t) => t.amount_cents).sort((a, b) => a - b);
  const median = amts.length ? amts[Math.floor(amts.length / 2)] : 0;
  const bigLimit = Math.max(10000, 3 * median);
  const paceByCat = new Map(), pendByCat = new Map(), countByCat = new Map(), oneOffs = [];
  for (const t of variable) {
    if (t.amount_cents > bigLimit) { oneOffs.push(t); continue; }
    paceByCat.set(t.category_id, (paceByCat.get(t.category_id) || 0) + t.amount_cents);
    countByCat.set(t.category_id, (countByCat.get(t.category_id) || 0) + 1);
  }
  // solo se extrapola el gasto frecuente (≥ 2 movimientos este mes); una factura suelta no se repite cada día
  for (const [id, n] of countByCat) if (n < 2) paceByCat.delete(id);
  pendExp.forEach((p) => pendByCat.set(p.category_id, (pendByCat.get(p.category_id) || 0) + p.amount_cents));
  const hist = new Map((S.prevCats || []).map((r) => [r.category_id, Number(r.total) / 3]));
  const w = day / dim;            // cuanto más avanzado el mes, más pesa el ritmo actual
  const projMap = new Map();
  const ids = new Set([...byCat.keys(), ...pendByCat.keys(), ...hist.keys()]);
  for (const id of ids) {
    if (!catOf(id) || catOf(id).kind !== "expense") continue;
    const base = (byCat.get(id) || 0) + (pendByCat.get(id) || 0);
    const pace = base + ((paceByCat.get(id) || 0) / day) * left;
    const h = hist.get(id);
    const p = h ? w * pace + (1 - w) * Math.max(h, base) : pace;
    projMap.set(id, Math.round(Math.max(base, p)));
  }
  const projCat = (id) => projMap.get(id) ?? ((byCat.get(id) || 0) + (pendByCat.get(id) || 0));
  const spent = sum(exp), pendExpTotal = sum(pendExp);
  const total = [...projMap.values()].reduce((a, b) => a + b, 0) + (byCat.get(null) || 0);
  const estVar = Math.max(0, total - spent - pendExpTotal);
  return { day, left, dim, spent, pendExp, pendInc, pendExpTotal, pendIncTotal: sum(pendInc), estVar, total,
           incTotal: tIn + sum(pendInc), projCat, oneOffs, bigLimit, usesHistory: hist.size > 0 };
}
function renderForecast(fc) {
  const sec = $("#fc-sec");
  sec.hidden = !fc || (!fc.spent && !fc.pendExpTotal);
  if (sec.hidden) return;
  const part = (v) => fc.total ? `${(v / fc.total) * 100}%` : "0";
  const bar = el("div", { className: "fc-bar", role: "img", aria: { label: `Gasto previsto ${fmt0(fc.total)}: gastado ${fmt0(fc.spent)}, periódicos pendientes ${fmt0(fc.pendExpTotal)}, estimado ${fmt0(fc.estVar)}` } },
    el("span", { className: "s1", style: { width: part(fc.spent) } }),
    fc.pendExpTotal ? el("span", { className: "s2", style: { width: part(fc.pendExpTotal) } }) : null,
    fc.estVar ? el("span", { className: "s3", style: { width: part(fc.estVar) } }) : null);
  const pendTxt = fc.pendExp.length
    ? fc.pendExp.slice(0, 4).map((p) => `${p.description} (${shortDate(p.date)})`).join(", ") + (fc.pendExp.length > 4 ? ` y ${fc.pendExp.length - 4} más` : "")
    : "ninguno";
  const saving = fc.incTotal - fc.total;
  const budgetTot = S.categories.filter((c) => c.kind === "expense" && !c.archived && c.monthly_budget_cents).reduce((x, c) => x + c.monthly_budget_cents, 0);
  const projBudgeted = S.categories.filter((c) => c.kind === "expense" && !c.archived && c.monthly_budget_cents).reduce((x, c) => x + fc.projCat(c.id), 0);
  $("#fc").replaceChildren(...[
    el("div", { className: "fc-head" },
      el("div", {}, el("span", { className: "label", textContent: "Gasto previsto" }), el("span", { className: "num", textContent: fmt0(fc.total) })),
      fc.incTotal ? el("div", {}, el("span", { className: "label", textContent: "Ahorro previsto" }), el("span", { className: "num" + (saving < 0 ? " neg" : ""), textContent: (saving < 0 ? "−" : "") + fmt0(Math.abs(saving)) })) : null),
    bar,
    el("ul", { className: "fc-legend" },
      el("li", {}, el("i", { className: "k s1" }), el("span", { textContent: "Ya gastado" }), el("b", { textContent: fmt0(fc.spent) })),
      el("li", {}, el("i", { className: "k s2" }), el("span", { textContent: `Periódicos pendientes: ${pendTxt}` }), el("b", { textContent: fmt0(fc.pendExpTotal) })),
      el("li", {}, el("i", { className: "k s3" }), el("span", { textContent: `Resto estimado para los ${fc.left} día${fc.left === 1 ? "" : "s"} que quedan` + (fc.usesHistory ? " (ritmo de este mes y lo habitual en meses anteriores)" : " (al ritmo de este mes)") }), el("b", { textContent: fmt0(fc.estVar) }))),
    fc.oneOffs.length ? el("p", { className: "hint", textContent: `Gastos puntuales que no se extrapolan: ${fc.oneOffs.slice(0, 3).map((t) => `${t.description} (${fmt0(t.amount_cents)})`).join(", ")}${fc.oneOffs.length > 3 ? "…" : ""}` }) : null,
    fc.pendIncTotal ? el("p", { className: "hint", textContent: `Ingresos previstos: ${fmt0(fc.incTotal)}, incluidos ${fmt0(fc.pendIncTotal)} de periódicos que aún no han llegado.` }) : null,
    budgetTot ? el("p", { className: "hint", textContent: `Categorías con presupuesto: previsión ${fmt0(projBudgeted)} de ${fmt0(budgetTot)}` + (projBudgeted > budgetTot ? ` (${fmt0(projBudgeted - budgetTot)} por encima)` : " (dentro)") }) : null,
    fc.day < 5 ? el("p", { className: "hint", textContent: "Es principio de mes: la estimación se irá afinando con los días." }) : null].filter(Boolean));
}

// ---------- avisos ----------
function computeAlerts(byCat, fc, tIn, tOut) {
  if (!sameMonth(S.month, new Date())) return [];
  const out = [], pct = S.household.budget_alert_pct, bal = S.household.balance_alert_cents;
  for (const c of S.categories.filter((c) => c.kind === "expense" && !c.archived && c.monthly_budget_cents)) {
    const spent = byCat.get(c.id) || 0, b = c.monthly_budget_cents;
    if (pct != null && spent > b) out.push({ key: `over:${c.id}`, level: "bad", text: `${c.name}: presupuesto superado en ${fmt0(spent - b)} (${fmt0(spent)} de ${fmt0(b)})` });
    else if (pct != null && pct < 100 && spent >= b * pct / 100) out.push({ key: `pct:${c.id}`, level: "warn", text: `${c.name}: lleváis el ${Math.round(spent / b * 100)} % del presupuesto (quedan ${fmt0(b - spent)})` });
    else if (pct != null && fc && fc.day >= 5 && fc.projCat(c.id) > b) out.push({ key: `fc:${c.id}`, level: "warn", text: `${c.name}: a este ritmo acabará en ${fmt0(fc.projCat(c.id))}, ${fmt0(fc.projCat(c.id) - b)} por encima del presupuesto` });
  }
  if (bal != null) {
    const saldo = tIn - tOut;
    const s = (v) => (v < 0 ? "−" : "") + fmt0(Math.abs(v));
    if (saldo < bal) out.push({ key: "bal", level: "bad", text: `El saldo del mes es ${s(saldo)}, por debajo de vuestro aviso de ${s(bal)}` });
    else if (fc && fc.day >= 5 && fc.incTotal - fc.total < bal) out.push({ key: "balfc", level: "warn", text: `A este ritmo terminaréis el mes con ${s(fc.incTotal - fc.total)}, por debajo de vuestro aviso de ${s(bal)}` });
  }
  return out.sort((a, b) => (a.level === "bad" ? 0 : 1) - (b.level === "bad" ? 0 : 1));
}
function renderAlerts(byCat, fc, tIn, tOut) {
  const alerts = computeAlerts(byCat, fc, tIn, tOut);
  $("#alerts-sec").hidden = !alerts.length;
  $("#alerts").replaceChildren(...alerts.map((a) => el("li", { className: a.level },
    el("span", { className: "ic", aria: { hidden: "true" }, textContent: a.level === "bad" ? "!" : "↗" }), el("span", { textContent: a.text }))));
  // notificación dentro de la app cuando aparece un aviso nuevo (también si lo provoca tu pareja)
  const keys = new Set(alerts.map((a) => a.key));
  if (S.alertKeys && sameMonth(S.month, new Date())) {
    const fresh = alerts.find((a) => !S.alertKeys.has(a.key));
    if (fresh) toast(`⚠ ${fresh.text}`);
  }
  if (sameMonth(S.month, new Date())) S.alertKeys = keys;
}

// ---------- presupuestos ----------
function renderBudgets(byCat, fc) {
  const cats = S.categories.filter((c) => c.kind === "expense" && !c.archived && c.monthly_budget_cents);
  $("#budget-sec").hidden = !cats.length;
  if (!cats.length) return;
  const now = new Date(), isCurrent = S.month.getMonth() === now.getMonth() && S.month.getFullYear() === now.getFullYear();
  const dayShare = isCurrent ? now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() : 1;
  let tb = 0, ts = 0;
  const rows = cats.map((c) => {
    const spent = byCat.get(c.id) || 0, b = c.monthly_budget_cents, ratio = spent / b;
    tb += b; ts += spent;
    const over = spent > b, warn = !over && ratio >= 0.9;
    const fill = el("span", { className: "fl" + (over ? " over" : ""), style: { width: `${Math.min(ratio, 1) * 100}%`, background: over ? "" : col(c.color) } });
    const proj = fc && fc.day >= 5 ? fc.projCat(c.id) : null;
    const status = (over ? `⚠ ${fmt0(spent - b)} por encima` : warn ? `Casi agotado · quedan ${fmt0(b - spent)}` : `Quedan ${fmt0(b - spent)}`)
      + (proj != null && !over ? ` · previsión ${fmt0(proj)}${proj > b ? ` (${fmt0(proj - b)} por encima)` : ""}` : "");
    return el("div", { className: "b" + (over ? " is-over" : "") },
      el("div", { className: "bh" },
        el("span", { className: "nm" }, el("span", { className: "dot", style: { background: col(c.color) } }), c.name),
        el("span", { className: "v", textContent: `${fmt0(spent)} / ${fmt0(b)}` })),
      el("div", { className: "tr", role: "progressbar", aria: { valuenow: Math.round(ratio * 100), valuemin: 0, valuemax: 100, label: `${c.name}: ${Math.round(ratio * 100)} % del presupuesto` } },
        fill, isCurrent && !over ? el("span", { className: "today", style: { left: `${dayShare * 100}%` }, title: "Lo que tocaría llevar gastado hoy" }) : null),
      el("div", { className: "bs" + (over ? " over" : warn ? " warn" : ""), textContent: status }));
  });
  $("#budgets").replaceChildren(...rows);
  $("#budget-total").textContent = `En total: ${fmt0(ts)} de ${fmt0(tb)} presupuestados` + (isCurrent ? " · la marca vertical indica lo que tocaría llevar hoy" : "");
}

// ---------- gráfico por categoría ----------
function renderChart(byCat, total) {
  const box = $("#chart");
  if (!total) { box.replaceChildren(el("p", { className: "muted", textContent: "Sin gastos este mes" })); return; }
  const rows = [...byCat].map(([id, v]) => ({ id, c: catOf(id) || { name: "Sin categoría", color: "#a8a29e" }, v })).sort((a, b) => b.v - a.v);
  const max = rows[0].v;
  const pct = (v) => Math.round((v / total) * 100);
  const tip = (r) => `${r.c.name}: ${fmt(r.v)} (${pct(r.v)} %)`;
  const stack = el("div", { className: "stack", role: "img", aria: { label: "Reparto del gasto: " + rows.map(tip).join(", ") } },
    ...rows.map((r) => el("span", { title: tip(r), style: { flex: `${r.v} 0 0`, background: col(r.c.color) } })));
  box.replaceChildren(stack, ...rows.map((r) =>
    el("div", { className: "r", title: `${tip(r)} · toca para ver sus movimientos`, onclick: () => showCategoryMovements(r.id) },
      el("span", { className: "dot", style: { background: col(r.c.color) } }),
      el("span", { className: "nm", textContent: r.c.name }),
      el("span", { className: "tr" }, el("span", { className: "fl", style: { display: "block", width: `${(r.v / max) * 100}%`, background: col(r.c.color) } })),
      el("span", { className: "v" }, fmt(r.v), el("small", { textContent: `${pct(r.v)} %` })))));
}

// ---------- gráfico circular de los gastos del mes ----------
function renderDonut(byCat, total) {
  const box = $("#donut"); if (!box) return;
  if (!total) { box.replaceChildren(el("p", { className: "muted", textContent: "Sin gastos este mes" })); return; }
  let rows = [...byCat].map(([id, v]) => ({ id, c: catOf(id) || { name: "Sin categoría", color: "#a8a29e" }, v })).sort((a, b) => b.v - a.v);
  if (rows.length > 7) {       // más de 7 porciones no se distinguen: el resto se agrupa
    const rest = rows.slice(6);
    rows = rows.slice(0, 6).concat([{ id: "__otras", c: { name: `Otras (${rest.length})`, color: "#8a8f98" }, v: rest.reduce((a, r) => a + r.v, 0) }]);
  }
  const R = 70, SW = 26, C = 2 * Math.PI * R, gap = rows.length > 1 ? 2.2 : 0;
  const pct = (v) => Math.round((v / total) * 100);
  const center = (main, sub, sub2) => {
    vText.textContent = main; lText.textContent = sub; l2Text.textContent = sub2 || "";
  };
  const vText = svg("text", { class: "d-val", x: 0, y: -4, "text-anchor": "middle" });
  const lText = svg("text", { class: "d-lab", x: 0, y: 16, "text-anchor": "middle" });
  const l2Text = svg("text", { class: "d-lab", x: 0, y: 32, "text-anchor": "middle" });
  const ring = svg("g", { transform: "rotate(-90)" });
  let off = 0, sel = null;
  const segs = new Map(), items = new Map();
  const reset = () => { sel = null; center(fmt0(total), "gastado", `${rows.length === 1 ? "1 categoría" : rows.length + " categorías"}`); segs.forEach((p) => p.classList.remove("on", "dim")); items.forEach((li) => li.classList.remove("on")); };
  const select = (r) => {
    sel = r.id;
    center(fmt(r.v), r.c.name, `${pct(r.v)} %`);
    segs.forEach((p, id) => { p.classList.toggle("on", id === r.id); p.classList.toggle("dim", id !== r.id); });
    items.forEach((li, id) => li.classList.toggle("on", id === r.id));
  };
  const filterBy = (r) => {
    if (r.id === "__otras") return;
    showCategoryMovements(r.id);
  };
  for (const r of rows) {
    const frac = r.v / total, len = Math.max(frac * C - gap, 0.6);
    const seg = svg("circle", { r: R, cx: 0, cy: 0, fill: "none", stroke: col(r.c.color), "stroke-width": SW,
      "stroke-dasharray": `${len} ${C - len}`, "stroke-dashoffset": -off, class: "seg", tabindex: "0", role: "button",
      "aria-label": `${r.c.name}: ${fmt(r.v)}, ${pct(r.v)} %` });
    seg.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") select(r); });
    seg.addEventListener("focus", () => select(r));
    seg.addEventListener("click", () => sel === r.id ? filterBy(r) : select(r));     // en el móvil: 1er toque informa, 2º filtra
    seg.addEventListener("keydown", (e) => { if (e.key === "Enter") filterBy(r); });
    segs.set(r.id, seg); ring.append(seg);
    off += frac * C;
  }
  const g = svg("svg", { viewBox: "-100 -100 200 200", class: "donut-svg", role: "img",
    "aria-label": "Gastos del mes por categoría: " + rows.map((r) => `${r.c.name} ${pct(r.v)} %`).join(", ") }, ring, vText, lText, l2Text);
  g.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") reset(); });
  const legend = el("ul", { className: "donut-legend" }, ...rows.map((r) => {
    const li = el("li", { tabIndex: 0, onclick: () => sel === r.id ? filterBy(r) : select(r), onkeydown: (e) => e.key === "Enter" && filterBy(r),
      onpointerenter: (e) => e.pointerType === "mouse" && select(r) },
      el("span", { className: "dot", style: { background: col(r.c.color) } }),
      el("span", { className: "nm", textContent: r.c.name }),
      el("span", { className: "p", textContent: `${pct(r.v)} %` }),
      el("b", { textContent: fmt0(r.v) }));
    items.set(r.id, li); return li;
  }));
  legend.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") reset(); });
  box.replaceChildren(el("div", { className: "donut-wrap" }, g, legend),
    el("p", { className: "hint", textContent: "Toca una porción para ver su detalle; vuelve a tocarla para ver sus movimientos." }));
  reset();
}

// ---------- evolución 12 meses ----------
function renderTrend() {
  const box = $("#trend");
  const months = Array.from({ length: 12 }, (_, i) => addMonths(S.month, i - 11));
  const map = new Map((S.trend || []).map((r) => [r.month, r]));
  const data = months.map((d) => ({ d, key: iso(d), inc: Number(map.get(iso(d))?.income || 0), exp: Number(map.get(iso(d))?.expense || 0) }));
  const max = Math.max(...data.map((r) => Math.max(r.inc, r.exp)));
  if (!max) { box.replaceChildren(el("p", { className: "muted", textContent: "Aún no hay datos de meses anteriores" })); return; }
  const W = 520, H = 150, top = 18, base = 122, colW = W / 12, bw = Math.min(14, colW * 0.3);
  const nice = (v) => { const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v); };
  const gmax = nice(max / 100) * 100, y = (v) => base - (v / gmax) * (base - top);
  const bar = (x, v, cls) => {
    if (!v) return svg("rect", { x, y: base - 1, width: bw, height: 1, class: cls, opacity: ".35" });
    const h = Math.max(base - y(v), 2), r = Math.min(3, h / 2), yt = base - h;
    return svg("path", { class: cls, d: `M${x},${base}V${yt + r}Q${x},${yt} ${x + r},${yt}H${x + bw - r}Q${x + bw},${yt} ${x + bw},${yt + r}V${base}Z` });
  };
  const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "trend-svg", role: "img",
    "aria-label": "Ingresos y gastos de los últimos 12 meses: " + data.map((r) => `${monthFmt.format(r.d)}: ingresos ${fmt0(r.inc)}, gastos ${fmt0(r.exp)}`).join("; ") });
  g.append(svg("line", { x1: 0, x2: W, y1: top, y2: top, class: "grid" }),
           svg("text", { x: 0, y: top - 5, class: "axis" }, document.createTextNode(fmt0(gmax))),
           svg("line", { x1: 0, x2: W, y1: base, y2: base, class: "baseline" }));
  data.forEach((r, i) => {
    const cx = i * colW + colW / 2, sel = i === 11;
    if (sel) g.append(svg("rect", { x: i * colW + 2, y: top - 2, width: colW - 4, height: base - top + 22, rx: 8, class: "sel" }));
    g.append(bar(cx - bw - 1, r.inc, "in"), bar(cx + 1, r.exp, "out"),
      svg("text", { x: cx, y: base + 16, class: "axis" + (sel ? " cur" : ""), "text-anchor": "middle" }, document.createTextNode(monShort.format(r.d).replace(".", ""))));
    const hit = svg("rect", { x: i * colW, y: 0, width: colW, height: H, class: "hit", tabindex: "0" });
    const show = (ev) => showTip(ev, [cap(monthFmt.format(r.d)), `Ingresos ${fmt(r.inc)}`, `Gastos ${fmt(r.exp)}`, `Ahorro ${r.inc - r.exp < 0 ? "−" : ""}${fmt(Math.abs(r.inc - r.exp))}`]);
    hit.addEventListener("pointerenter", show); hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerleave", hideTip); hit.addEventListener("focus", show); hit.addEventListener("blur", hideTip);
    hit.addEventListener("click", () => { hideTip(); if (!sel) { S.month = r.d; refresh(); } });
    g.append(hit);
  });
  box.replaceChildren(g);
}
function showTip(ev, lines) {
  const t = byId("tip");
  t.replaceChildren(el("strong", { textContent: lines[0] }), ...lines.slice(1).map((l) => el("div", { textContent: l })));
  t.hidden = false;
  const r = ev.target.getBoundingClientRect ? ev.target.getBoundingClientRect() : { left: ev.clientX, top: ev.clientY, width: 0 };
  const x = Math.min(Math.max((ev.clientX ?? r.left + r.width / 2) + 12, 8), innerWidth - t.offsetWidth - 8);
  const yv = Math.max((ev.clientY ?? r.top) - t.offsetHeight - 12, 8);
  t.style.left = x + "px"; t.style.top = yv + "px";
}
const hideTip = () => (byId("tip").hidden = true);

// ---------- comparativa ----------
function renderInsights(byCat, total) {
  const ul = $("#insights"); const out = [];
  const prevMonth = (S.trend || []).find((r) => r.month === iso(addMonths(S.month, -1)));
  const now = new Date(), isCurrent = S.month.getMonth() === now.getMonth() && S.month.getFullYear() === now.getFullYear();
  const pctTxt = (p) => `${Math.abs(Math.round(p * 100))} %`;
  if (prevMonth && Number(prevMonth.expense) > 0 && total > 0) {
    const pe = Number(prevMonth.expense), p = (total - pe) / pe;
    if (Math.abs(p) >= 0.03)
      out.push({ up: p > 0, text: `En total, ${pctTxt(p)} ${p > 0 ? "más" : "menos"} que ${monthFmt.format(addMonths(S.month, -1)).split(" ")[0]} (${fmt0(total)} frente a ${fmt0(pe)})${isCurrent ? ", y el mes aún no ha terminado" : ""}` });
    else out.push({ up: null, text: `En total, prácticamente igual que el mes pasado (${fmt0(total)})` });
  }
  const prev = new Map((S.prevCats || []).map((r) => [r.category_id, Number(r.total) / 3]));
  const ids = new Set([...byCat.keys(), ...prev.keys()]);
  const changes = [];
  for (const id of ids) {
    const cur = byCat.get(id) || 0, avg = prev.get(id) || 0, c = catOf(id);
    if (!c || (cur < 2000 && avg < 2000)) continue;
    if (!avg) { changes.push({ id, diff: cur, text: `${c.name}: ${fmt0(cur)}, sin gasto en los 3 meses anteriores`, up: true }); continue; }
    const p = (cur - avg) / avg;
    if (Math.abs(p) >= 0.15 && Math.abs(cur - avg) >= 1000)
      changes.push({ id, diff: Math.abs(cur - avg), up: p > 0, text: `${c.name}: ${pctTxt(p)} ${p > 0 ? "más" : "menos"} que la media de los 3 meses anteriores (${fmt0(cur)} frente a ${fmt0(avg)})` });
  }
  changes.sort((a, b) => b.diff - a.diff).slice(0, 3).forEach((c) => out.push(c));
  if (!out.length) out.push({ up: null, text: (S.trend || []).some((r) => r.month < iso(S.month)) ? "Sin cambios destacables respecto a los meses anteriores" : "Cuando tengáis más meses registrados, aquí veréis cómo cambian vuestros gastos" });
  ul.replaceChildren(...out.map((o) => el("li", { className: o.up === true ? "up" : o.up === false ? "down" : "" },
    el("span", { className: "ic", aria: { hidden: "true" }, textContent: o.up === true ? "↑" : o.up === false ? "↓" : "•" }), el("span", { textContent: o.text }))));
}

// ---------- lista, búsqueda y filtro ----------
function txRow(t, withYear) {
  const c = catOf(t.category_id);
  const meta = [c?.name ?? "Sin categoría", `añadido por ${t.created_by === S.user.id ? "ti" : nameOf(t.created_by)}`].join(" · ");
  const tags = (t.tag_ids || []).map(tagOf).filter(Boolean);
  return el("li", { className: "tap", tabIndex: 0, onclick: () => openTx(t), onkeydown: (e) => e.key === "Enter" && openTx(t) },
    el("div", { className: "main" },
      el("div", { className: "t", textContent: t.description }),
      el("div", { className: "s" }, c ? el("span", { className: "dot", style: { background: col(c.color) } }) : null,
        el("span", { textContent: meta + (t.recurring_id ? " · ↻" : "") + (t.receipt_path ? " · 🧾" : "") }),
        ...tags.map((g) => el("span", { className: "tagpill" }, el("i", { style: { background: col(g.color) } }), g.name)))),
    el("span", { className: t.kind === "income" ? "a in" : "a", textContent: (t.kind === "income" ? "+" : "−") + fmt(t.amount_cents) }));
}
// Cuántos movimientos enseña la tarjeta (se guarda por persona; 0 = todos)
const listCount = () => { const n = S.members.find((m) => m.user_id === S.user.id)?.home_layout?.listCount; return Number.isInteger(n) ? n : 10; };
async function setListCount(n) {
  const me = S.members.find((m) => m.user_id === S.user.id);
  const L = myLayout();
  const layout = { ...(me.home_layout || {}), order: me.home_layout?.order || L.order, hidden: me.home_layout?.hidden || [...L.hidden], listCount: n };
  const before = me.home_layout;
  me.home_layout = layout; S.listExpanded = false;
  S.q || isTagFilter() ? runSearch() : renderList();
  const { error } = await sb.from("household_members").update({ home_layout: layout }).eq("user_id", S.user.id);
  if (error) { me.home_layout = before; toast(friendly(error)); }
}
function renderRows(rows, emptyText, withYear) {
  const list = $("#m-list");
  if (!rows.length) { list.replaceChildren(el("li", { className: "empty", textContent: emptyText })); return; }
  const n = listCount(), all = rows.length;
  const limited = n > 0 && !S.listExpanded && all > n;
  const shown = limited ? rows.slice(0, n) : rows;
  const out = []; let last = null;
  for (const t of shown) {
    if (t.spent_on !== last) { last = t.spent_on; out.push(el("li", { className: "day", textContent: (withYear ? dayFmtY : dayFmt).format(parseDate(t.spent_on)) })); }
    out.push(txRow(t, withYear));
  }
  if (n > 0 && all > n) {
    out.push(el("li", { className: "more" }, el("button", { type: "button", className: "btn small more-btn",
      textContent: S.listExpanded ? "Ver menos" : `Ver todos (${all - n} más)`,
      aria: { expanded: !!S.listExpanded },
      onclick: () => {
        const wasExpanded = S.listExpanded;
        S.listExpanded = !S.listExpanded;
        renderRows(rows, emptyText, withYear);
        if (wasExpanded) $("[data-widget=list]").scrollIntoView({ behavior: "smooth", block: "start" });
      } })));
  }
  list.replaceChildren(...out);
}
function renderList() {
  if (S.view !== "main") return;
  if (isTagFilter()) { runSearch(); return; }
  const rows = S.fcat ? S.tx.filter((t) => t.category_id === S.fcat) : S.tx;
  const c = catOf(S.fcat);
  $("#list-title").textContent = c ? `Movimientos · ${c.name} (${fmt(rows.reduce((s, t) => s + t.amount_cents, 0))})` : "Movimientos";
  renderRows(rows, S.fcat ? "No hay movimientos de esta categoría este mes" : "Aún no hay movimientos este mes. Pulsa + para añadir uno.");
}
async function runSearch() {
  if (S.view !== "main") return;
  const clean = S.q.replace(/[%_*\\(),."']/g, " ").trim();
  const tagId = isTagFilter() ? S.fcat.slice(4) : null;
  if (!clean && !tagId) { renderList(); return; }
  const stamp = `${clean}|${S.fcat}`;
  let query = sb.from("transactions").select("id, kind, category_id, amount_cents, description, spent_on, recurring_id, created_by, tag_ids, receipt_path")
    .in("kind", ["expense", "income"])
    .order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(tagId && !clean ? 500 : 100);
  if (clean) query = query.ilike("description", `%${clean}%`);
  if (tagId) query = query.contains("tag_ids", [tagId]);
  else if (S.fcat) query = query.eq("category_id", S.fcat);
  const { data, error } = await query;
  if (error) return toast(friendly(error));
  if (`${S.q.replace(/[%_*\\(),."']/g, " ").trim()}|${S.fcat}` !== stamp) return;   // llegó una búsqueda más nueva
  const tot = data.filter((t) => t.kind === "expense").reduce((s, t) => s + t.amount_cents, 0);
  const n = data.length >= 100 && !(tagId && !clean) ? "100+" : String(data.length);
  const tg = tagId && tagOf(tagId);
  $("#list-title").textContent = tg && !clean
    ? `# ${tg.name} · ${n} movimiento${data.length === 1 ? "" : "s"}` + (tot ? ` · ${fmt(tot)} en gastos` : "")
    : `${n} resultado${data.length === 1 ? "" : "s"}` + (tot ? ` · ${fmt(tot)} en gastos` : "");
  renderRows(data, clean ? `Nada coincide con «${S.q}»` : "Aún no hay movimientos con esta etiqueta", true);
}

// ---------- formulario de movimiento ----------
const dlg = byId("tx-dialog"), f = byId("tx-form");
let editing = null, kind = "expense", selTags = new Set(), catTouched = false, ruleUsed = null;
// ticket: path = foto ya guardada; blob = foto nueva (comprimida); removed = quitar la guardada
let receipt = { path: null, blob: null, url: null, removed: false };

// ---------- fotos de tickets ----------
const TICKETS = sb.storage.from("tickets");
// Reduce la foto a 1600 px como máximo y JPEG ~78 %: unos 200-400 KB en vez de 3-5 MB
function compressImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/") && !/\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) return reject(new Error("Elige una imagen"));
    const src = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const max = 1600, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(src);
      c.toBlob((b) => b ? resolve(b) : reject(new Error("No se pudo procesar la foto")), "image/jpeg", 0.78);
    };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error("Este formato de foto no es compatible. Prueba a hacer la foto desde la app o con una captura.")); };
    img.src = src;
  });
}
async function signedUrl(path) {
  const { data, error } = await TICKETS.createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}
function setReceiptUI() {
  const has = !!(receipt.blob || (receipt.path && !receipt.removed));
  byId("receipt-preview").hidden = !has;
  byId("receipt-add").hidden = has;
  if (has && receipt.url) byId("receipt-img").src = receipt.url;
}
async function pickReceipt(input) {
  const file = input.files?.[0]; input.value = "";
  if (!file) return;
  const st = byId("receipt-status"); st.hidden = false; st.textContent = "Preparando la foto…";
  try {
    const blob = await compressImage(file);
    if (receipt.url?.startsWith("blob:")) URL.revokeObjectURL(receipt.url);
    receipt.blob = blob; receipt.url = URL.createObjectURL(blob);
    st.textContent = `Foto lista (${Math.round(blob.size / 1024)} KB). Se subirá al guardar.`;
    setReceiptUI();
  } catch (e) { st.textContent = ""; st.hidden = true; toast(friendly(e)); }
}
byId("receipt-input").addEventListener("change", (e) => pickReceipt(e.target));
byId("receipt-change").addEventListener("change", (e) => pickReceipt(e.target));
// "Hacer foto": capture="environment" abre directamente la cámara trasera del móvil
byId("receipt-camera").addEventListener("change", (e) => pickReceipt(e.target));
byId("receipt-recamera").addEventListener("change", (e) => pickReceipt(e.target));
byId("receipt-remove").addEventListener("click", () => {
  if (receipt.url?.startsWith("blob:")) URL.revokeObjectURL(receipt.url);
  receipt.blob = null; receipt.url = null; receipt.removed = !!receipt.path;
  byId("receipt-status").hidden = !receipt.removed;
  byId("receipt-status").textContent = receipt.removed ? "La foto se quitará al guardar." : "";
  setReceiptUI();
});
const imgDlg = byId("img-dialog");
byId("receipt-open").addEventListener("click", () => openImage(receipt.url));
byId("img-close").addEventListener("click", () => imgDlg.close());
imgDlg.addEventListener("click", (e) => { if (e.target === imgDlg) imgDlg.close(); });
function openImage(url) {
  if (!url) return;
  byId("img-full").src = url; byId("img-download").href = url;
  imgDlg.showModal();
}
// Sube la foto nueva (si hay) y devuelve la ruta; borra del almacén las fotos que ya no se usan
async function uploadReceipt() {
  if (!receipt.blob) return null;
  const path = `${S.household.id}/${crypto.randomUUID()}.jpg`;
  const { error } = await TICKETS.upload(path, receipt.blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error("No se pudo subir la foto: " + friendly(error));
  return path;
}
const removeFile = (path) => path ? TICKETS.remove([path]).catch(() => {}) : Promise.resolve();

function setKind(k) {
  kind = k;
  byId("tx-kind").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.kind === k));
  const cats = S.categories.filter((c) => c.kind === k && (!c.archived || c.id === editing?.category_id));
  const prev = f.cat.value;
  f.cat.replaceChildren(...cats.map((c) => el("option", { value: c.id, textContent: c.name })));
  if (cats.some((c) => c.id === prev)) f.cat.value = prev;
}
byId("tx-kind").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && !editing) setKind(b.dataset.kind); });
byId("tx-cancel").addEventListener("click", () => dlg.close());

function renderTplChips() {
  const box = byId("tpl-chips");
  box.hidden = !!editing || !S.templates.length;
  box.replaceChildren(...S.templates.filter((t) => catOf(t.category_id)).map((t) => el("button", {
    type: "button", className: "chip tpl", title: `${t.description}${t.amount_cents ? " · " + fmt(t.amount_cents) : ""}`,
    onclick: () => useTemplate(t) }, t.description, t.amount_cents ? el("small", { textContent: fmt(t.amount_cents) }) : null)));
}
function useTemplate(t) {
  setKind(t.kind); f.cat.value = t.category_id; f.desc.value = t.description;
  f.amount.value = t.amount_cents ? centsToInput(t.amount_cents) : "";
  selTags = new Set((t.tag_ids || []).filter(tagOf)); catTouched = true; ruleUsed = null;
  renderTagChips(); updateRuleHint(); updateRepeatUI();
  (t.amount_cents ? f.querySelector("button[type=submit]") : f.amount).focus();
}
function renderTagChips() {
  const box = byId("tag-chips");
  const chips = S.tags.map((g) => el("button", { type: "button", className: "chip" + (selTags.has(g.id) ? " on" : ""), aria: { pressed: selTags.has(g.id) },
    onclick: () => { selTags.has(g.id) ? selTags.delete(g.id) : selTags.add(g.id); renderTagChips(); } },
    el("i", { style: { background: col(g.color) } }), g.name));
  const add = el("button", { type: "button", className: "chip add", textContent: "+ Nueva", onclick: () => {
    const inp = el("input", { className: "chip-input", maxLength: 30, placeholder: "Nombre", aria: { label: "Nueva etiqueta" } });
    let fired = false;
    const done = async () => {
      if (fired) return; fired = true;
      const name = inp.value.trim(); if (!name) { renderTagChips(); return; }
      const used = new Set(S.tags.map((g) => g.color));
      const color = PALETTE.find((p) => !used.has(p)) ?? PALETTE[S.tags.length % PALETTE.length];
      const { data, error } = await sb.from("tags").insert({ household_id: S.household.id, name, color }).select("id, name, color").single();
      if (error) { toast(/tags_name_uq|duplicate/.test(error.message) ? "Ya existe una etiqueta con ese nombre" : friendly(error)); renderTagChips(); return; }
      S.tags.push(data); S.tags.sort((a, b) => a.name.localeCompare(b.name)); selTags.add(data.id); renderTagChips();
    };
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); done(); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); renderTagChips(); } });
    inp.addEventListener("blur", done, { once: true });
    add.replaceWith(inp); inp.focus();
  } });
  box.replaceChildren(...chips, add);
}
function updateRuleHint() {
  const p = byId("rule-hint");
  if (editing) { p.hidden = true; return; }
  if (ruleUsed) { p.hidden = false; p.replaceChildren(`Categoría puesta por la regla «${ruleUsed.pattern}»`); return; }
  const desc = f.desc.value.trim(), c = catOf(f.cat.value);
  if (catTouched && desc.length >= 2 && c && !matchRule(desc)) {
    const pattern = desc.slice(0, 60);
    p.hidden = false;
    p.replaceChildren(el("button", { type: "button", className: "link", textContent: `+ Crear regla: «${pattern}» → ${c.name}`, onclick: async () => {
      const { error } = await sb.from("rules").insert({ household_id: S.household.id, pattern, category_id: c.id });
      if (error) return toast(/rules_pattern_uq|duplicate/.test(error.message) ? "Ya hay una regla con ese texto" : friendly(error));
      await loadRefs(); ruleUsed = matchRule(desc); updateRuleHint(); toast("Regla creada: la próxima vez la categoría se pondrá sola");
    } }));
    return;
  }
  p.hidden = true;
}
f.desc.addEventListener("input", () => {
  if (editing) return;
  if (!catTouched) {
    const r = matchRule(f.desc.value);
    if (r) { const c = catOf(r.category_id); if (c.kind !== kind) setKind(c.kind); f.cat.value = c.id; }
    ruleUsed = r;
  }
  updateRuleHint();
});
f.cat.addEventListener("change", () => { catTouched = true; ruleUsed = null; updateRuleHint(); });
byId("tx-kind").addEventListener("click", () => { if (!editing) { ruleUsed = null; updateRuleHint(); } });
byId("tx-save-tpl").addEventListener("click", (e) => {
  const desc = f.desc.value.trim();
  if (!desc || !f.cat.value) { f.desc.focus(); return toast("Escribe al menos el concepto y la categoría"); }
  const raw = f.amount.value.trim(), cents = raw ? parseCents(raw) : null;
  if (raw && !cents) return toast("Importe no válido");
  busy(e.target.parentElement, async () => {
    check(await sb.from("templates").insert({ household_id: S.household.id, kind, category_id: f.cat.value, amount_cents: cents, description: desc, tag_ids: [...selTags] }));
    await loadRefs(); renderTplChips();
    toast(`Plantilla «${desc}» guardada${cents ? "" : " (sin importe fijo)"}`);
  });
});

function repeatSpec() {
  const v = f.repeat.value;
  if (!v) return null;
  let freq, every;
  if (v === "custom") { freq = f.unit.value; every = Math.min(Math.max(Math.round(Number(f.every.value) || 1), 1), 12); }
  else [freq, every] = [v.split(":")[0], Number(v.split(":")[1])];
  let end = null;
  if (f.endmode.value === "date" && f.enddate.value) end = f.enddate.value;
  if (f.endmode.value === "count") {
    const n = Math.min(Math.max(Math.round(Number(f.endcount.value) || 1), 1), 500);
    end = stepDate(f.date.value, freq, every, n - 1);
  }
  return { freq, every, end };
}
function updateRepeatUI() {
  const v = f.repeat.value;
  byId("repeat-custom").hidden = v !== "custom";
  byId("repeat-end").hidden = !v;
  byId("repeat-time").hidden = !v;
  byId("receipt-field").hidden = !!v;
  byId("end-date-wrap").hidden = f.endmode.value !== "date";
  byId("end-count-wrap").hidden = f.endmode.value !== "count";
  byId("date-label").textContent = v ? "Primera vez" : "Fecha";
  const p = byId("repeat-preview");
  const spec = repeatSpec();
  if (!spec || !f.date.value) { p.hidden = true; return; }
  if (spec.end && spec.end < f.date.value) { p.hidden = false; p.textContent = "La fecha final es anterior a la primera"; return; }
  const next = [];
  for (let k = 0; k < 4; k++) { const d = stepDate(f.date.value, spec.freq, spec.every, k); if (spec.end && d > spec.end) break; next.push(shortDate(d)); }
  let times = "";
  if (spec.end) { let n = 0; while (n < 600 && stepDate(f.date.value, spec.freq, spec.every, n) <= spec.end) n++; times = ` · ${n} ${n === 1 ? "vez" : "veces"}, hasta el ${shortDate(spec.end)}`; }
  const amt = parseCents(f.amount.value);
  p.hidden = false;
  p.textContent = `${freqLabel(spec.freq, spec.every)}${f.rtime.value ? ` a las ${f.rtime.value}` : ""}${amt ? ` · ${fmt(amt)}` : ""}${times}. Próximas: ${next.join(", ")}${next.length === 4 && (!spec.end || stepDate(f.date.value, spec.freq, spec.every, 4) <= spec.end) ? "…" : ""}`;
}
["change", "input"].forEach((ev) => f.addEventListener(ev, (e) => {
  if (["repeat", "every", "unit", "endmode", "enddate", "endcount", "date", "amount", "rtime"].includes(e.target.name)) updateRepeatUI();
}));

function openTx(t = null) {
  editing = t; f.reset();
  selTags = new Set((t?.tag_ids || []).filter(tagOf)); catTouched = !!t; ruleUsed = null;
  if (receipt.url?.startsWith("blob:")) URL.revokeObjectURL(receipt.url);
  receipt = { path: t?.receipt_path || null, blob: null, url: null, removed: false };
  byId("receipt-status").hidden = true; byId("receipt-img").removeAttribute("src");
  setReceiptUI();
  if (receipt.path) {
    const p = receipt.path;
    byId("receipt-status").hidden = false; byId("receipt-status").textContent = "Cargando la foto…";
    signedUrl(p).then((u) => { if (receipt.path === p && !receipt.blob) { receipt.url = u; setReceiptUI(); byId("receipt-status").hidden = true; } })
      .catch(() => { byId("receipt-status").textContent = "No se pudo cargar la foto."; });
  }
  setKind(t?.kind ?? "expense");
  if (t) {
    f.amount.value = centsToInput(t.amount_cents); f.desc.value = t.description; f.cat.value = t.category_id;
    f.date.value = t.spent_on;
    byId("tx-meta").textContent = `Añadido por ${t.created_by === S.user.id ? "ti" : nameOf(t.created_by)}` +
      (t.recurring_id ? " · generado por un movimiento periódico (puedes cambiar la serie en Ajustes)" : "");
  } else {
    const today = new Date();
    f.date.value = S.month.getMonth() === today.getMonth() && S.month.getFullYear() === today.getFullYear() ? iso(today) : iso(S.month);
    byId("tx-meta").textContent = "";
  }
  byId("repeat-block").hidden = !!t;
  byId("tx-delete").hidden = !t;
  byId("tx-save-tpl").hidden = !!t;
  byId("open-import").hidden = !!t;
  renderTplChips(); renderTagChips(); updateRuleHint();
  updateRepeatUI();
  dlg.showModal();
  if (!t) f.amount.focus();
}

f.addEventListener("submit", (e) => {
  e.preventDefault();
  const cents = parseCents(f.amount.value);
  if (!cents) return toast("Importe no válido");
  if (!f.cat.value) return toast("Crea antes una categoría en Ajustes");
  const row = { category_id: f.cat.value, amount_cents: cents, description: f.desc.value.trim(), tag_ids: [...selTags].filter(tagOf) };
  const spec = editing ? null : repeatSpec();
  if (spec?.end && spec.end < f.date.value) return toast("La fecha final es anterior a la primera");
  busy(f, async () => {
    const newPath = spec ? null : await uploadReceipt();
    const oldPath = editing?.receipt_path || null;          // se guarda antes de actualizar
    if (editing) {
      const upd = { ...row, spent_on: f.date.value };
      if (newPath) upd.receipt_path = newPath; else if (receipt.removed) upd.receipt_path = null;
      const { error } = await sb.from("transactions").update(upd).eq("id", editing.id);
      if (error) { await removeFile(newPath); throw error; }
      if ((newPath || receipt.removed) && oldPath && oldPath !== newPath) await removeFile(oldPath);
      toast("Cambios guardados");
    } else if (spec) {
      check(await sb.from("recurring").insert({ ...row, paid_by: S.user.id, household_id: S.household.id, kind,
        frequency: spec.freq, interval_count: spec.every, start_date: f.date.value, next_date: f.date.value, end_date: spec.end, run_time: f.rtime.value || null }));
      check(await sb.rpc("run_recurring"));
      toast(`Guardado · ${freqLabel(spec.freq, spec.every).toLowerCase()}`);
    } else {
      const { error } = await sb.from("transactions").insert({ ...row, paid_by: S.user.id, household_id: S.household.id, kind, spent_on: f.date.value, receipt_path: newPath });
      if (error) { await removeFile(newPath); throw error; }
      toast((kind === "income" ? "Ingreso guardado" : "Gasto guardado") + (newPath ? " con su ticket" : ""));
    }
    dlg.close();
    S.month = firstOfMonth(parseDate(f.date.value));
    refresh();
  });
});

byId("tx-delete").addEventListener("click", () => {
  if (!editing || !confirm(`¿Eliminar «${editing.description}»?`)) return;
  const oldPath = editing.receipt_path;
  busy(f, async () => {
    check(await sb.from("transactions").delete().eq("id", editing.id));
    await removeFile(oldPath);
    dlg.close(); toast("Eliminado"); refresh();
  });
});

// ---------- importar un pedido (Amazon u otra tienda) y repartirlo por categorías ----------
const imp = { dlg: byId("imp-dialog"), items: [], orderNo: null };
byId("open-import").addEventListener("click", () => {
  dlg.close();
  byId("imp-step1").hidden = false; byId("imp-step2").hidden = true;
  byId("imp-text").value = ""; byId("imp-status1").hidden = true;
  imp.dlg.showModal(); byId("imp-text").focus();
});
["imp-cancel", "imp-cancel2"].forEach((id) => byId(id).addEventListener("click", () => imp.dlg.close()));
byId("imp-back").addEventListener("click", () => { byId("imp-step2").hidden = true; byId("imp-step1").hidden = false; });
byId("imp-pdf").addEventListener("change", async (e) => {
  const file = e.target.files?.[0]; e.target.value = "";
  if (!file) return;
  const st = byId("imp-status1"); st.hidden = false; st.textContent = "Leyendo el PDF…";
  try {
    const text = await pdfToText(file);
    if (!text.trim()) throw new Error("El PDF no tiene texto (¿es una foto escaneada?). Prueba a pegar el texto del pedido.");
    byId("imp-text").value = text; st.textContent = "PDF leído. Revisa y pulsa «Analizar».";
    analyzeOrder();
  } catch (err) { st.textContent = ""; st.hidden = true; toast(friendly(err)); }
});
byId("imp-parse").addEventListener("click", analyzeOrder);

function analyzeOrder() {
  const text = byId("imp-text").value;
  if (!text.trim()) return toast("Pega primero el texto del pedido");
  const r = parseOrderText(text);
  if (!r.items.length) return toast("No he encontrado artículos con precio. Prueba a copiar la página «Detalles del pedido» completa o sube la factura en PDF.");
  imp.orderNo = r.orderNo; imp.parsed = r;
  imp.items = r.items.map((it) => { const s = suggestCategory(it.title, S.categories, matchRule); return { title: it.title, cents: it.cents, qty: it.qty, cat: s.id, why: s.why }; });
  byId("imp-date").value = r.date || iso(new Date());
  byId("imp-total").value = centsToInput(r.total ?? (r.itemsSum + r.shipping - r.discount));
  byId("imp-head").textContent = `Revisa el pedido${r.orderNo ? ` ${r.orderNo}` : ""}`;
  byId("imp-step1").hidden = true; byId("imp-step2").hidden = false;
  drawImpItems();
}
function drawImpItems() {
  const cats = S.categories.filter((c) => c.kind === "expense" && !c.archived);
  byId("imp-items").replaceChildren(...imp.items.map((it, k) => {
    const t = el("input", { value: it.title, maxLength: 110, aria: { label: "Artículo" } });
    t.addEventListener("input", () => { it.title = t.value; drawImpPreview(); });
    const a = el("input", { value: centsToInput(it.cents), inputMode: "decimal", className: "imp-amt", aria: { label: "Precio" } });
    a.addEventListener("change", () => { const c = parseCents(a.value); if (!c) { toast("Precio no válido"); a.value = centsToInput(it.cents); return; } it.cents = c; drawImpPreview(); });
    const sel = el("select", { aria: { label: "Categoría" } }, ...cats.map((c) => el("option", { value: c.id, textContent: c.name })));
    sel.value = it.cat || "";
    sel.addEventListener("change", () => { it.cat = sel.value; it.why = "elegida por ti"; drawImpItems(); });
    const c = catOf(it.cat);
    return el("li", {},
      el("div", { className: "imp-row1" }, t, el("button", { type: "button", className: "x", textContent: "×", title: "Quitar línea", aria: { label: `Quitar ${it.title}` }, onclick: () => { imp.items.splice(k, 1); drawImpItems(); } })),
      el("div", { className: "imp-row2" },
        c ? el("span", { className: "dot", style: { background: col(c.color) } }) : null, sel, a, el("span", { className: "cur-s", textContent: "€" })),
      it.qty > 1 || it.why ? el("div", { className: "s", textContent: [it.qty > 1 ? `${it.qty} unidades` : null, it.why ? `categoría: ${it.why}` : null].filter(Boolean).join(" · ") }) : null);
  }));
  drawImpPreview();
}
byId("imp-add").addEventListener("click", () => {
  imp.items.push({ title: "", cents: 100, qty: 1, cat: suggestCategory("", S.categories).id, why: null });
  drawImpItems(); byId("imp-items").lastElementChild?.querySelector("input")?.focus();
});
["imp-total", "imp-tag", "imp-tag-on"].forEach((id) => byId(id).addEventListener("input", drawImpPreview));
document.querySelectorAll("input[name=imp-mode]").forEach((r) => r.addEventListener("change", drawImpPreview));

// Calcula los movimientos que se van a crear (con envío y descuentos repartidos para cuadrar con el total)
function importPlan() {
  const total = parseCents(byId("imp-total").value);
  const items = imp.items.filter((it) => it.cents > 0 && it.cat);
  if (!total || !items.length) return { total, rows: [], items };
  const fin = distribute(items.map((it) => it.cents), total);
  const byItem = items.map((it, k) => ({ ...it, final: fin[k] }));
  const perItem = document.querySelector("input[name=imp-mode]:checked").value === "item";
  const pre = imp.orderNo ? "Amazon" : "Pedido";
  let rows;
  if (perItem) rows = byItem.map((it) => ({ cat: it.cat, cents: it.final, desc: `${pre}: ${it.title || "artículo"}`.slice(0, 120) }));
  else {
    const g = new Map();
    byItem.forEach((it) => { const x = g.get(it.cat) || { cat: it.cat, cents: 0, titles: [] }; x.cents += it.final; x.titles.push(it.title || "artículo"); g.set(it.cat, x); });
    const short = (t) => t.length <= 32 ? t : t.slice(0, 32).replace(/[\s,;:-]+\S*$/, "") + "…";
    rows = [...g.values()].map((x) => ({ cat: x.cat, cents: x.cents,
      desc: (x.titles.length === 1 ? `${pre}: ${x.titles[0]}` : `${pre} (${x.titles.length}): ${x.titles.map(short).join(", ")}`).slice(0, 120) }));
  }
  return { total, rows: rows.filter((r) => r.cents > 0), items, sum: items.reduce((s, it) => s + it.cents, 0) };
}
function drawImpPreview() {
  const p = importPlan(), r = imp.parsed || {};
  const sumEl = byId("imp-sum");
  if (!p.total) { sumEl.textContent = "Escribe el total pagado."; byId("imp-preview").replaceChildren(); byId("imp-save").disabled = true; return; }
  const diff = p.total - (p.sum || 0);
  const parts = [`Artículos: ${fmt(p.sum || 0)}`];
  if (r.shipping) parts.push(`envío ${fmt(r.shipping)}`);
  if (r.discount) parts.push(`descuentos −${fmt(r.discount)}`);
  let msg = parts.join(" · ") + ` · total pagado ${fmt(p.total)}.`;
  if (Math.abs(diff) > 0) msg += ` La diferencia (${diff > 0 ? "+" : "−"}${fmt(Math.abs(diff))}) se reparte entre los artículos según su precio.`;
  if (p.sum && Math.abs(diff) > p.sum * 0.3) msg += " ⚠ Es una diferencia grande: revisa que no falte o sobre algún artículo.";
  sumEl.textContent = msg;
  byId("imp-preview").replaceChildren(...p.rows.map((row) => {
    const c = catOf(row.cat);
    return el("li", {}, el("span", { className: "dot", style: { background: col(c?.color) } }),
      el("span", { className: "nm", textContent: `${c?.name ?? "—"} · ${row.desc}` }), el("b", { textContent: fmt(row.cents) }));
  }));
  const n = p.rows.length;
  byId("imp-save").disabled = !n;
  byId("imp-save").textContent = n ? `Crear ${n} movimiento${n === 1 ? "" : "s"}` : "Crear movimientos";
}
byId("imp-save").addEventListener("click", (e) => {
  const p = importPlan(), date = byId("imp-date").value;
  if (!p.rows.length || !date) return toast("Revisa la fecha, el total y los artículos");
  busy(e.target.closest(".dialog-actions"), async () => {
    let tagIds = [];
    if (byId("imp-tag-on").checked && byId("imp-tag").value.trim()) {
      const name = byId("imp-tag").value.trim();
      let tag = S.tags.find((g) => norm(g.name) === norm(name));
      if (!tag) {
        const used = new Set(S.tags.map((g) => g.color));
        const color = PALETTE.find((q) => !used.has(q)) ?? PALETTE[S.tags.length % PALETTE.length];
        tag = check(await sb.from("tags").insert({ household_id: S.household.id, name, color }).select("id, name, color").single());
        S.tags.push(tag);
      }
      tagIds = [tag.id];
    }
    check(await sb.from("transactions").insert(p.rows.map((row) => ({
      household_id: S.household.id, kind: "expense", category_id: row.cat, paid_by: S.user.id,
      amount_cents: row.cents, description: row.desc, spent_on: date, tag_ids: tagIds }))));
    imp.dlg.close();
    toast(`Pedido importado: ${p.rows.length} movimiento${p.rows.length === 1 ? "" : "s"} (${fmt(p.total)})`);
    S.month = firstOfMonth(parseDate(date));
    refresh();
  });
});

// ---------- Face ID / huella (passkeys) ----------
async function offerPasskey() {
  if (!canPasskey() || store.get("pk-asked") === "1" || store.get("pk-has") === "1") return;
  try {
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return;
    const { data } = await sb.auth.passkey.list();
    if (data?.length) { store.set("pk-has", "1"); return; }
  } catch { return; }
  const b = $("#passkey-banner"); if (!b) return;
  b.hidden = false;
  $("#pk-no").addEventListener("click", () => { store.set("pk-asked", "1"); b.hidden = true; });
  $("#pk-yes").addEventListener("click", () => busy(b, async () => {
    await registerPasskey(); b.hidden = true; store.set("pk-asked", "1");
  }));
}
async function registerPasskey() {
  check(await sb.auth.registerPasskey());
  store.set("pk-has", "1");
  toast("Listo: la próxima vez podrás entrar con Face ID o huella");
}

// ---------- ajustes ----------
function showSettings() {
  S.view = "settings"; mount("tpl-settings"); setDock("settings");
  $("#btn-logout").addEventListener("click", () => { S.view = "main"; sb.auth.signOut(); });
  $("#btn-csv").addEventListener("click", exportCsv);
  const catBtns = app.querySelectorAll(".seg button[data-kind]");
  catBtns.forEach((b) => b.addEventListener("click", () => {
    S.catKind = b.dataset.kind;
    catBtns.forEach((x) => x.classList.toggle("on", x === b));
    renderCats();
  }));
  catBtns.forEach((x) => x.classList.toggle("on", x.dataset.kind === S.catKind));

  const add = $("#cat-add");
  add.addEventListener("submit", (e) => {
    e.preventDefault();
    const used = new Set(S.categories.filter((c) => c.kind === S.catKind && !c.archived).map((c) => c.color));
    const color = PALETTE.find((p) => !used.has(p)) ?? PALETTE[used.size % PALETTE.length];
    busy(add, async () => {
      check(await sb.from("categories").insert({ household_id: S.household.id, kind: S.catKind, name: add.name.value.trim(), color }));
      add.reset(); await loadCategories(); renderCats(); fillRuleCats();
    });
  });

  const nf = $("#name-form");
  nf.dname.value = nameOf(S.user.id);
  nf.addEventListener("submit", (e) => { e.preventDefault(); busy(nf, async () => {
    check(await sb.from("household_members").update({ display_name: nf.dname.value.trim() }).eq("user_id", S.user.id));
    S.members = check(await sb.from("household_members").select("user_id, display_name, home_layout")); toast("Nombre guardado"); }); });
  if (S.members.length < 2) $("#s-code").textContent = S.household.invite_code; else $("#s-code-wrap").hidden = true;

  // tema
  const seg = $("#theme-seg");
  const markTheme = () => seg.querySelectorAll("button").forEach((b) => { const on = b.dataset.theme === getTheme(); b.classList.toggle("on", on); b.setAttribute("aria-checked", on); b.setAttribute("role", "radio"); });
  markTheme();
  seg.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; applyTheme(b.dataset.theme); markTheme(); renderCats(); });

  // cambiar contraseña: se comprueba la actual antes de cambiarla
  const pw = $("#pw-form");
  pw.addEventListener("submit", (e) => {
    e.preventDefault();
    if (pw.p1.value !== pw.p2.value) return toast("Las contraseñas nuevas no coinciden");
    if (pw.p1.value === pw.cur.value) return toast("La nueva contraseña debe ser distinta de la actual");
    busy(pw, async () => {
      const { error: e1 } = await sb.auth.signInWithPassword({ email: S.user.email, password: pw.cur.value });
      if (e1) throw new Error(/Invalid login/i.test(e1.message) ? "La contraseña actual no es correcta" : e1.message);
      check(await sb.auth.updateUser({ password: pw.p1.value }));
      pw.reset(); toast("Contraseña cambiada");
    });
  });
  $("#pw-forgot").addEventListener("click", (e) => busy(e.target.parentElement, async () => {
    check(await sb.auth.resetPasswordForEmail(S.user.email, { redirectTo: location.origin + location.pathname }));
    toast(`Te hemos enviado un enlace a ${S.user.email}`);
  }));

  $("#pk-add").addEventListener("click", (e) => busy(e.target.parentElement, async () => { await registerPasskey(); renderPasskeys(); }));

  // etiquetas
  const ta = $("#tag-add");
  ta.addEventListener("submit", (e) => {
    e.preventDefault();
    const used = new Set(S.tags.map((g) => g.color));
    const color = PALETTE.find((p) => !used.has(p)) ?? PALETTE[S.tags.length % PALETTE.length];
    busy(ta, async () => {
      const { error } = await sb.from("tags").insert({ household_id: S.household.id, name: ta.name.value.trim(), color });
      if (error) throw new Error(/tags_name_uq|duplicate/.test(error.message) ? "Ya existe una etiqueta con ese nombre" : error.message);
      ta.reset(); await loadRefs(); renderTags();
    });
  });

  // reglas
  const ra = $("#rule-add");
  fillRuleCats();
  ra.addEventListener("submit", (e) => {
    e.preventDefault();
    busy(ra, async () => {
      const { error } = await sb.from("rules").insert({ household_id: S.household.id, pattern: ra.pattern.value.trim(), category_id: ra.cat.value });
      if (error) throw new Error(/rules_pattern_uq|duplicate/.test(error.message) ? "Ya hay una regla con ese texto" : error.message);
      ra.pattern.value = ""; await loadRefs(); renderRules(); toast("Regla añadida");
    });
  });

  // avisos
  const af = $("#alert-form");
  af.bal.value = S.household.balance_alert_cents != null ? centsToInput(S.household.balance_alert_cents).replace(/^-/, "−") : "";
  af.pct.value = S.household.budget_alert_pct != null ? String(S.household.budget_alert_pct) : "";
  af.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = af.bal.value.trim().replace("−", "-");
    let bal = null;
    if (raw) {
      const neg = raw.startsWith("-"), abs = raw.replace(/^-/, "");
      const v = /^0+([.,]0{1,2})?$/.test(abs) ? 0 : parseCents(abs);
      if (v == null) return toast("Importe del aviso no válido");
      bal = neg ? -v : v;
    }
    const pct = af.pct.value ? Number(af.pct.value) : null;
    busy(af, async () => {
      check(await sb.from("households").update({ balance_alert_cents: bal, budget_alert_pct: pct }).eq("id", S.household.id));
      S.household.balance_alert_cents = bal; S.household.budget_alert_pct = pct; S.alertKeys = null;
      toast("Avisos guardados");
    });
  });

  renderCats(); renderTags(); renderRules(); renderTemplates(); renderRecurring(); renderPasskeys();
}

function fillRuleCats() {
  const sel = $("#rule-add")?.cat; if (!sel) return;
  const prev = sel.value;
  const groups = [["expense", "Gastos"], ["income", "Ingresos"]].map(([k, label]) => {
    const g = el("optgroup", { label });
    S.categories.filter((c) => c.kind === k && !c.archived).forEach((c) => g.append(el("option", { value: c.id, textContent: c.name })));
    return g;
  });
  sel.replaceChildren(...groups); if (prev) sel.value = prev;
}
function renderTags() {
  const list = $("#tag-list"); if (!list) return;
  if (!S.tags.length) { list.replaceChildren(el("li", { className: "muted", textContent: "Aún no hay etiquetas" })); return; }
  list.replaceChildren(...S.tags.map((g) => {
    const name = el("input", { value: g.name, maxLength: 30, aria: { label: "Nombre de la etiqueta" } });
    name.addEventListener("change", async () => {
      const v = name.value.trim(); if (!v || v === g.name) { name.value = g.name; return; }
      const { error } = await sb.from("tags").update({ name: v }).eq("id", g.id);
      if (error) { toast(/duplicate|tags_name_uq/.test(error.message) ? "Ya existe una etiqueta con ese nombre" : friendly(error)); name.value = g.name; return; }
      g.name = v; toast("Etiqueta renombrada");
    });
    return el("li", {},
      el("button", { className: "swatch", style: { background: col(g.color) }, title: "Cambiar color", aria: { label: `Cambiar color de ${g.name}` }, onclick: async () => {
        const next = PALETTE[(PALETTE.indexOf(g.color) + 1) % PALETTE.length];
        const { error } = await sb.from("tags").update({ color: next }).eq("id", g.id);
        if (error) return toast(friendly(error)); g.color = next; renderTags();
      } }),
      name,
      el("button", { className: "x", textContent: "×", title: "Borrar etiqueta", aria: { label: `Borrar ${g.name}` }, onclick: async () => {
        if (!confirm(`¿Borrar la etiqueta «${g.name}»? Se quitará de los movimientos que la tengan (los movimientos no se borran).`)) return;
        const { error } = await sb.from("tags").delete().eq("id", g.id);
        if (error) return toast(friendly(error));
        await loadRefs(); renderTags(); renderTemplates();
      } }));
  }));
}
function renderRules() {
  const list = $("#rule-list"); if (!list) return;
  fillRuleCats();
  if (!S.rules.length) { list.replaceChildren(el("li", { className: "empty", textContent: "Aún no hay reglas" })); return; }
  list.replaceChildren(...S.rules.map((r) => {
    const c = catOf(r.category_id);
    return el("li", {},
      el("div", { className: "main" },
        el("div", { className: "t" }, "Contiene ", el("strong", { textContent: `«${r.pattern}»` })),
        el("div", { className: "s" }, c ? el("span", { className: "dot", style: { background: col(c.color) } }) : null,
          el("span", { textContent: `→ ${c?.name ?? "categoría eliminada"}${c?.archived ? " (quitada)" : ""} · ${c?.kind === "income" ? "ingreso" : "gasto"}` }))),
      el("button", { className: "link danger", textContent: "Eliminar", onclick: async () => {
        const { error } = await sb.from("rules").delete().eq("id", r.id);
        if (error) return toast(friendly(error)); await loadRefs(); renderRules();
      } }));
  }));
}
function renderTemplates() {
  const list = $("#tpl-list"); if (!list) return;
  if (!S.templates.length) { list.replaceChildren(el("li", { className: "empty", textContent: "Aún no hay plantillas" })); return; }
  list.replaceChildren(...S.templates.map((t) => {
    const c = catOf(t.category_id), tags = (t.tag_ids || []).map(tagOf).filter(Boolean);
    return el("li", {},
      el("div", { className: "main" },
        el("div", { className: "t", textContent: `${t.description}${t.amount_cents ? ` · ${t.kind === "income" ? "+" : "−"}${fmt(t.amount_cents)}` : " · importe libre"}` }),
        el("div", { className: "s" }, c ? el("span", { className: "dot", style: { background: col(c.color) } }) : null,
          el("span", { textContent: c?.name ?? "—" }),
          ...tags.map((g) => el("span", { className: "tagpill" }, el("i", { style: { background: col(g.color) } }), g.name)))),
      el("div", { className: "rec-actions" },
        el("button", { className: "link", textContent: "Editar", onclick: (e) => e.target.closest("li").replaceWith(tplEditRow(t)) }),
        el("button", { className: "link danger", textContent: "Eliminar", onclick: async () => {
          if (!confirm(`¿Eliminar la plantilla «${t.description}»?`)) return;
          const { error } = await sb.from("templates").delete().eq("id", t.id);
          if (error) return toast(friendly(error)); await loadRefs(); renderTemplates();
        } })));
  }));
}
function tplEditRow(t) {
  const form = el("form", { className: "rec-edit" });
  const desc = el("input", { value: t.description, maxLength: 120, required: true, aria: { label: "Concepto" } });
  const amt = el("input", { value: t.amount_cents ? centsToInput(t.amount_cents) : "", inputMode: "decimal", placeholder: "libre", aria: { label: "Importe (opcional)" } });
  const cats = S.categories.filter((c) => c.kind === t.kind && (!c.archived || c.id === t.category_id));
  const cat = el("select", { required: true, aria: { label: "Categoría" } }, ...cats.map((c) => el("option", { value: c.id, textContent: c.name })));
  cat.value = t.category_id;
  const sel = new Set((t.tag_ids || []).filter(tagOf));
  const chips = el("div", { className: "chips" });
  const drawChips = () => chips.replaceChildren(...(S.tags.length ? S.tags.map((g) => el("button", {
    type: "button", className: "chip" + (sel.has(g.id) ? " on" : ""), aria: { pressed: sel.has(g.id) },
    onclick: () => { sel.has(g.id) ? sel.delete(g.id) : sel.add(g.id); drawChips(); } },
    el("i", { style: { background: col(g.color) } }), g.name)) : [el("span", { className: "hint", textContent: "No hay etiquetas (puedes crearlas más arriba)" })]));
  drawChips();
  form.append(
    el("label", {}, "Concepto", desc),
    el("div", { className: "row" }, el("label", {}, "Importe (€, opcional)", amt), el("label", {}, "Categoría", cat)),
    el("div", { className: "tags-field" }, el("span", { className: "flabel", textContent: "Etiquetas" }), chips),
    el("p", { className: "hint", textContent: `Plantilla de ${t.kind === "income" ? "ingreso" : "gasto"}. Deja el importe vacío para escribirlo cada vez.` }),
    el("div", { className: "dialog-actions" }, el("span", { className: "spacer" }),
      el("button", { type: "button", className: "btn", textContent: "Cancelar", onclick: () => renderTemplates() }),
      el("button", { className: "btn primary", textContent: "Guardar" })));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = amt.value.trim(), cents = raw ? parseCents(raw) : null;
    if (raw && !cents) return toast("Importe no válido");
    if (!desc.value.trim()) return toast("Escribe el concepto");
    busy(form, async () => {
      check(await sb.from("templates").update({ description: desc.value.trim(), amount_cents: cents, category_id: cat.value, tag_ids: [...sel] }).eq("id", t.id));
      await loadRefs(); renderTemplates(); toast("Plantilla actualizada");
    });
  });
  return el("li", { className: "editing" }, form);
}

let openSwatch = null;
function renderCats() {
  const list = $("#cat-list"); if (!list) return;
  $("#budget-hint").hidden = S.catKind !== "expense";
  const cats = S.categories.filter((c) => c.kind === S.catKind && !c.archived);
  const items = [];
  for (const c of cats) {
    const name = el("input", { value: c.name, maxLength: 30, aria: { label: "Nombre de la categoría" } });
    name.addEventListener("change", async () => {
      const v = name.value.trim(); if (!v || v === c.name) { name.value = c.name; return; }
      const { error } = await sb.from("categories").update({ name: v }).eq("id", c.id);
      if (error) { toast(friendly(error)); name.value = c.name; return; }
      c.name = v; toast("Categoría renombrada");
    });
    let budget = null;
    if (S.catKind === "expense") {
      budget = el("input", { className: "budget", inputMode: "decimal", placeholder: "—", value: c.monthly_budget_cents ? centsToInput(c.monthly_budget_cents) : "",
        aria: { label: `Presupuesto mensual de ${c.name} en euros` } });
      budget.addEventListener("change", async () => {
        const raw = budget.value.trim(), v = raw ? parseCents(raw) : null;
        if (raw && !v) { toast("Presupuesto no válido"); budget.value = c.monthly_budget_cents ? centsToInput(c.monthly_budget_cents) : ""; return; }
        const { error } = await sb.from("categories").update({ monthly_budget_cents: v }).eq("id", c.id);
        if (error) return toast(friendly(error));
        c.monthly_budget_cents = v; toast(v ? `Presupuesto de ${c.name}: ${fmt(v)} al mes` : `Sin presupuesto para ${c.name}`);
      });
    }
    items.push(el("li", {},
      el("button", { className: "swatch", style: { background: col(c.color) }, aria: { label: "Cambiar color" },
        onclick: () => { openSwatch = openSwatch === c.id ? null : c.id; renderCats(); } }),
      name,
      budget ? el("span", { className: "budget-wrap" }, budget, el("span", { className: "cur-s", textContent: "€/mes" })) : null,
      el("button", { className: "x", textContent: "×", title: "Quitar categoría", aria: { label: `Quitar ${c.name}` }, onclick: async () => {
        if (!confirm(`¿Quitar «${c.name}»? Los movimientos que ya la usan la conservarán.`)) return;
        const { error } = await sb.from("categories").update({ archived: true }).eq("id", c.id);
        if (error) return toast(friendly(error));
        c.archived = true; renderCats();
      } })));
    if (openSwatch === c.id) {
      const setColor = async (p) => {
        const { error } = await sb.from("categories").update({ color: p }).eq("id", c.id);
        if (error) return toast(friendly(error));
        c.color = p; openSwatch = null; renderCats();
      };
      const isCustom = !PALETTE.includes(c.color.toLowerCase());
      const picker = el("input", { type: "color", value: c.color.toLowerCase(), aria: { label: `Color personalizado para ${c.name}` } });
      picker.addEventListener("change", () => setColor(picker.value.toLowerCase()));
      items.push(el("li", { className: "swatches" },
        ...PALETTE.map((p) => el("button", { className: p === c.color ? "on" : "", style: { background: col(p) }, aria: { label: `Color ${p}` }, onclick: () => setColor(p) })),
        el("label", { className: "swatch-custom" + (isCustom ? " on" : ""), title: "Elegir cualquier color",
          style: isCustom ? { background: c.color } : {} }, picker)));
    }
  }
  list.replaceChildren(...(items.length ? items : [el("li", { className: "muted", textContent: "No hay categorías" })]));
}

async function renderRecurring() {
  const list = $("#rec-list"); if (!list) return;
  const { data: rows, error } = await sb.from("recurring")
    .select("id, kind, category_id, amount_cents, description, frequency, interval_count, start_date, end_date, next_date, run_time, active, created_by, tag_ids").order("created_at");
  if (error) return toast(friendly(error));
  if (S.view !== "settings") return;
  if (!rows.length) { list.replaceChildren(el("li", { className: "empty", textContent: "No tenéis movimientos periódicos" })); return; }
  list.replaceChildren(...rows.map((r) => recRow(r)));
}
function recRow(r) {
  const finished = r.end_date && r.next_date > r.end_date;
  const state = finished ? "finalizado" : !r.active ? "en pausa" : `próximo: ${shortDate(r.next_date)}${r.run_time ? ` a las ${hhmm(r.run_time)}` : ""}`;
  const info = [freqLabel(r.frequency, r.interval_count) + (r.run_time ? ` a las ${hhmm(r.run_time)}` : ""), catOf(r.category_id)?.name, state,
    r.end_date && !finished ? `hasta el ${shortDate(r.end_date)}` : null,
    `creado por ${r.created_by === S.user.id ? "ti" : nameOf(r.created_by)}`].filter(Boolean).join(" · ");
  const li = el("li", {},
    el("div", { className: "main" },
      el("div", { className: "t", textContent: `${r.description} · ${r.kind === "income" ? "+" : "−"}${fmt(r.amount_cents)}` }),
      el("div", { className: "s", textContent: info })),
    el("div", { className: "rec-actions" },
      el("button", { className: "link", textContent: "Editar", onclick: () => li.replaceWith(recEditRow(r)) }),
      finished ? null : el("button", { className: "link", textContent: r.active ? "Pausar" : "Reanudar", onclick: async () => {
        const { error } = await sb.from("recurring").update({ active: !r.active }).eq("id", r.id);
        if (error) return toast(friendly(error)); renderRecurring();
      } }),
      el("button", { className: "link danger", textContent: "Eliminar", onclick: async () => {
        if (!confirm(`¿Eliminar «${r.description}»? Los movimientos ya creados se mantienen.`)) return;
        const { error } = await sb.from("recurring").delete().eq("id", r.id);
        if (error) return toast(friendly(error)); renderRecurring();
      } })));
  return li;
}
function recEditRow(r) {
  const form = el("form", { className: "rec-edit" });
  const desc = el("input", { value: r.description, maxLength: 120, required: true, aria: { label: "Concepto" } });
  const amt = el("input", { value: centsToInput(r.amount_cents), inputMode: "decimal", required: true, aria: { label: "Importe" } });
  const end = el("input", { type: "date", value: r.end_date || "", min: r.start_date, aria: { label: "Último día (opcional)" } });
  const cats = S.categories.filter((c) => c.kind === r.kind && (!c.archived || c.id === r.category_id));
  const cat = el("select", { required: true, aria: { label: "Categoría" } }, ...cats.map((c) => el("option", { value: c.id, textContent: c.name })));
  cat.value = r.category_id;
  const sel = new Set((r.tag_ids || []).filter(tagOf));
  const chips = el("div", { className: "chips" });
  const drawChips = () => chips.replaceChildren(...(S.tags.length ? S.tags.map((g) => el("button", {
    type: "button", className: "chip" + (sel.has(g.id) ? " on" : ""), aria: { pressed: sel.has(g.id) },
    onclick: () => { sel.has(g.id) ? sel.delete(g.id) : sel.add(g.id); drawChips(); } },
    el("i", { style: { background: col(g.color) } }), g.name)) : [el("span", { className: "hint", textContent: "No hay etiquetas" })]));
  drawChips();
  const past = el("input", { type: "checkbox" });
  // frecuencia
  const PRESETS = [["weekly:1", "Cada semana"], ["weekly:2", "Cada 2 semanas"], ["monthly:1", "Cada mes"], ["monthly:2", "Cada 2 meses"],
    ["monthly:3", "Cada 3 meses (trimestral)"], ["monthly:6", "Cada 6 meses"], ["yearly:1", "Cada año"], ["custom", "Personalizada…"]];
  const freq = el("select", { aria: { label: "Frecuencia" } }, ...PRESETS.map(([v, t]) => el("option", { value: v, textContent: t })));
  const cur = `${r.frequency}:${r.interval_count || 1}`;
  freq.value = PRESETS.some(([v]) => v === cur) ? cur : "custom";
  const every = el("input", { type: "number", min: 1, max: 12, value: r.interval_count || 1, inputMode: "numeric", aria: { label: "Cada cuántos" } });
  const unit = el("select", { aria: { label: "Unidad" } }, ...[["weekly", "semanas"], ["monthly", "meses"], ["yearly", "años"]].map(([v, t]) => el("option", { value: v, textContent: t })));
  unit.value = r.frequency;
  const customRow = el("div", { className: "row" }, el("label", {}, "Cada", every), el("label", {}, " ", unit));
  customRow.hidden = freq.value !== "custom";
  const next = el("input", { type: "date", value: r.next_date, required: true, aria: { label: "Próxima vez" } });
  const time = el("input", { type: "time", value: hhmm(r.run_time), aria: { label: "Hora (opcional)" } });
  const preview = el("p", { className: "preview" });
  const spec = () => {
    const [f0, n0] = freq.value === "custom" ? [unit.value, Math.min(Math.max(Math.round(Number(every.value) || 1), 1), 12)] : [freq.value.split(":")[0], Number(freq.value.split(":")[1])];
    return { f: f0, n: n0 };
  };
  const drawPreview = () => {
    customRow.hidden = freq.value !== "custom";
    if (!next.value) { preview.textContent = "Elige la próxima fecha."; return; }
    const { f, n } = spec();
    const dates = [];
    for (let k = 0; k < 4; k++) { const d = stepDate(next.value, f, n, k); if (end.value && d > end.value) break; dates.push(shortDate(d)); }
    preview.textContent = `${freqLabel(f, n)}${time.value ? ` a las ${time.value}` : ""}. Próximas: ${dates.join(", ")}${dates.length === 4 ? "…" : ""}`;
  };
  [freq, every, unit, next, time, end].forEach((x) => x.addEventListener("input", drawPreview));
  drawPreview();
  form.append(
    el("label", {}, "Concepto", desc),
    el("div", { className: "row" }, el("label", {}, "Importe (€)", amt), el("label", {}, "Categoría", cat)),
    el("label", {}, "Frecuencia", freq),
    customRow,
    el("div", { className: "row" }, el("label", {}, "Próxima vez", next), el("label", {}, "Hora (opcional)", time)),
    preview,
    el("label", {}, "Termina (opcional)", end),
    el("div", { className: "tags-field" }, el("span", { className: "flabel", textContent: "Etiquetas" }), chips),
    el("label", { className: "check" }, past, el("span", { textContent: "Aplicar también la categoría y las etiquetas a los movimientos ya creados de esta serie" })),
    el("p", { className: "hint", textContent: "El importe, el concepto y la frecuencia se aplican a los próximos movimientos; los ya creados no cambian." }),
    el("div", { className: "dialog-actions" }, el("span", { className: "spacer" }),
      el("button", { type: "button", className: "btn", textContent: "Cancelar", onclick: () => renderRecurring() }),
      el("button", { className: "btn primary", textContent: "Guardar" })));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const c = parseCents(amt.value); if (!c) return toast("Importe no válido");
    busy(form, async () => {
      const tags = [...sel].filter(tagOf);
      if (end.value && next.value && end.value < next.value) throw new Error("La fecha en que termina es anterior a la próxima vez");
      check(await sb.from("recurring").update({ description: desc.value.trim(), amount_cents: c, end_date: end.value || null, category_id: cat.value, tag_ids: tags }).eq("id", r.id));
      // frecuencia, próxima fecha u hora cambiadas → se reprograma la serie (lo ya creado no cambia)
      const { f, n: every2 } = spec();
      let moved = null;
      if (f !== r.frequency || every2 !== (r.interval_count || 1) || next.value !== r.next_date || (time.value || "") !== hhmm(r.run_time)) {
        moved = check(await sb.rpc("reschedule_recurring", { p_id: r.id, p_next: next.value, p_frequency: f, p_every: every2, p_time: time.value || null }));
        await sb.rpc("run_recurring");      // por si la nueva fecha y hora ya han llegado
      }
      let n = 0;
      if (past.checked) {
        const { data, error } = await sb.from("transactions").update({ category_id: cat.value, tag_ids: tags }).eq("recurring_id", r.id).select("id");
        if (error) throw error; n = data.length;
      }
      toast((past.checked ? `Serie actualizada y ${n} movimiento${n === 1 ? "" : "s"} ya creado${n === 1 ? "" : "s"}` : "Movimiento periódico actualizado")
        + (moved && moved !== next.value ? ` · ese día ya estaba apuntado, la próxima será el ${shortDate(moved)}` : ""));
      renderRecurring();
    });
  });
  return el("li", { className: "editing" }, form);
}

async function renderPasskeys() {
  const list = $("#pk-list"); if (!list) return;
  if (!canPasskey()) { $("#pk-add").hidden = true; $("#pk-hint").textContent = "Este navegador no admite Face ID / huella."; return; }
  let keys = [];
  try { const { data, error } = await sb.auth.passkey.list(); if (error) throw error; keys = data || []; }
  catch (e) { list.replaceChildren(); $("#pk-hint").textContent = friendly(e); return; }
  if (keys.length) store.set("pk-has", "1");
  list.replaceChildren(...keys.map((k) => el("li", {},
    el("div", { className: "main" },
      el("div", { className: "t", textContent: k.friendly_name || "Passkey" }),
      el("div", { className: "s", textContent: [k.created_at ? `Añadida el ${shortDate(String(k.created_at).slice(0, 10))}` : null, k.last_used_at ? `último uso ${shortDate(String(k.last_used_at).slice(0, 10))}` : null].filter(Boolean).join(" · ") })),
    el("button", { className: "link danger", textContent: "Quitar", onclick: async () => {
      if (!confirm("¿Quitar este acceso con Face ID / huella?")) return;
      const { error } = await sb.auth.passkey.delete({ passkeyId: k.id });
      if (error) return toast(friendly(error));
      renderPasskeys();
    } }))));
}

function exportCsv() {
  const esc = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const kindName = { expense: "Gasto", income: "Ingreso" };
  const rows = [["Fecha", "Tipo", "Concepto", "Categoría", "Etiquetas", "Importe", "Añadido por", "Ticket"]]
    .concat((S.tx || []).map((t) => [t.spent_on, kindName[t.kind], t.description, catOf(t.category_id)?.name ?? "",
      (t.tag_ids || []).map(tagOf).filter(Boolean).map((g) => g.name).join(", "),
      (t.amount_cents / 100).toFixed(2).replace(".", ","), nameOf(t.created_by), t.receipt_path ? "sí" : ""]));
  const csv = "﻿" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
  const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `movimientos-${iso(S.month).slice(0, 7)}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
