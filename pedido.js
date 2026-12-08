// =====================================================================
//  Lector de pedidos (Amazon y similares). Todo ocurre en el móvil:
//  el texto o el PDF del pedido no se envía a ningún sitio.
// =====================================================================

export const norm = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Importes en formato español con símbolo de moneda: "19,99 €", "EUR 19,99", "1.299,00 €", "-5,00 €"
const NUM = String.raw`[-−]?\s?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}`;
const AMOUNT_RE = new RegExp(String.raw`(?:EUR|€)\s*(${NUM})|(${NUM})\s*(?:€|EUR)`, "gi");
export function amountsIn(line) {
  const out = [];
  for (const m of line.matchAll(AMOUNT_RE)) {
    const raw = (m[1] || m[2]).replace(/\s/g, "").replace("−", "-");
    const neg = raw.startsWith("-");
    const cents = Math.round(Number(raw.replace("-", "").replace(/\./g, "").replace(",", ".")) * 100);
    out.push({ cents: neg ? -cents : cents, index: m.index, length: m[0].length });
  }
  return out;
}
const stripAmounts = (line) => line.replace(AMOUNT_RE, " ").replace(/\s+/g, " ").trim();

const MONTHS = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const pad = (n) => String(n).padStart(2, "0");

// Tipos de línea del resumen (sin tildes, en minúsculas)
const TOTAL_RE = /^(importe total|total del pedido|total \(iva incluido\)|total iva incluido|total a pagar|total pagado|total de la factura|total factura|total)\b/;
const SUBTOTAL_RE = /(subtotal|^productos\b|total (de )?(los )?(productos|articulos)|suma de (los )?articulos|total antes de impuestos|base imponible|^iva\b|\biva \d|impuestos?\b|total sin iva|total neto)/;
const SHIPPING_RE = /(gastos de envio|^envio\b|^envio:|transporte y manipulacion|envio y manipulacion|gastos de transporte|coste de envio)/;
const DISCOUNT_RE = /(descuento|promocion|cupon|ahorro|rebaja|oferta aplicada|bonificacion|vale\b)/;
const PAYMENT_RE = /(tarjeta|visa|mastercard|american express|paypal|bizum|metodo de pago|forma de pago|cobrado|cargo en|cheque regalo|saldo de|tarjeta regalo|reembolso|importe pagado con)/;
// Líneas que nunca son el nombre de un artículo
const NOISE_RE = /^(vendido por|enviado por|vendido y enviado|comprar de nuevo|comprar otra vez|ver tu articulo|ver el articulo|ver detalles|ver factura|devolver|devoluciones?|devolucion|elegible|puedes devolver|plazo de devolucion|cantidad|cant\b|unidades|entregado|entrega|llega|llegara|pedido|n[ºo°]? de pedido|numero de pedido|realizado|fecha|envio a|enviar a|direccion|escribir|opini|seguir el envio|archivar|problema con|factura|estado|precio|condicion|nuevo$|tipo|descripcion|iva|resumen|gracias|hola|prime$|amazon\.es|amazon eu|subtotal|total|pagina|ref\b|asin|isbn|referencia)/;

function looksLikeTitle(line) {
  const n = norm(line);
  if (n.length < 6 || NOISE_RE.test(n)) return false;
  const letters = (n.match(/[a-zñ]/g) || []).length;
  if (letters < 4 || letters / n.length < 0.45) return false;
  if (/^\d{3}-\d{7}-\d{7}$/.test(n)) return false;
  return true;
}
function cleanTitle(t) {
  return t.replace(/\b\d{1,2}(?:,\d+)?\s?%/g, " ").replace(/(\s\d{1,3})+\s*$/, "").replace(/^(precio|importe)\s*:?\s*/i, "").replace(/\b(cantidad|cant\.?|unidades)\s*:?\s*\d+\b/gi, "")
    .replace(/\b\d+\s*x\b|\bx\s*\d+\b/gi, "").replace(/\s{2,}/g, " ").replace(/[\s·|,;:-]+$/, "").trim().slice(0, 110);
}
function qtyIn(line) {
  const m = norm(line).match(/(?:cantidad|cant\.?|unidades)\s*:?\s*(\d{1,3})\b|\b(\d{1,2})\s*x\b|\bx\s*(\d{1,2})\b/);
  return m ? Number(m[1] || m[2] || m[3]) : null;
}

export function parseDate(text) {
  const lines = text.split(/\n/);
  const pick = (re) => {
    for (const pass of [true, false]) {
      for (const l of lines) {
        const n = norm(l);
        if (pass && !/(pedido|realizado|fecha|factura)/.test(n)) continue;
        const m = n.match(re);
        if (m) return m;
      }
    }
    return null;
  };
  let m = pick(/(\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?: de)? (\d{4})/);
  if (m) return `${m[3]}-${pad(MONTHS[m[2]])}-${pad(m[1])}`;
  m = pick(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (m && Number(m[2]) <= 12) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}

// Devuelve los artículos y el resumen del pedido
export function parseOrderText(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/ /g, " ").trim()).filter(Boolean);
  const items = [], used = new Set();
  let shipping = 0, discount = 0, subtotal = null;
  const totals = [];
  const orderNo = (text.match(/\b\d{3}-\d{7}-\d{7}\b/) || [])[0] || null;

  lines.forEach((line, i) => {
    const amts = amountsIn(line);
    if (!amts.length) return;
    const n = norm(stripAmounts(line));
    const value = amts[amts.length - 1].cents;        // en filas de factura, el último importe es el total de la fila
    if (PAYMENT_RE.test(n)) return;
    if (SHIPPING_RE.test(n)) { shipping += Math.abs(value); used.add(i); return; }
    if (DISCOUNT_RE.test(n) || value < 0) { discount += Math.abs(value); used.add(i); return; }
    if (SUBTOTAL_RE.test(n)) { if (/^productos|articulos/.test(n)) subtotal = value; used.add(i); return; }
    if (TOTAL_RE.test(n)) { totals.push(value); used.add(i); return; }
    if (value <= 0) return;
    // nombre del artículo: el texto de la propia línea o la línea con pinta de título más cercana por encima
    let title = null, from = i;
    const own = cleanTitle(stripAmounts(line));
    if (looksLikeTitle(own)) title = own;
    else {
      for (let j = i - 1; j >= Math.max(0, i - 7); j--) {
        if (used.has(j) || amountsIn(lines[j]).length) break;
        if (looksLikeTitle(lines[j])) { title = cleanTitle(lines[j]); from = j; break; }
      }
    }
    if (!title) return;
    let qty = null;
    for (let j = from; j <= Math.min(lines.length - 1, i + 1); j++) qty = qty || qtyIn(lines[j]);
    if (!qty && amts.length > 1) { const m = line.slice(0, amts[0].index).match(/\s(\d{1,3})\s*$/); if (m) qty = Number(m[1]); }
    const single = amts.length === 1;
    const cents = single && qty && qty > 1 ? value * qty : value;
    // el mismo artículo repetido muy cerca (Amazon a veces lo muestra dos veces) se cuenta una vez
    const dup = items.find((it) => it.title === title && it.cents === cents && i - it.line <= 4);
    if (dup) return;
    items.push({ title, cents, qty: qty || 1, line: i });
    for (let j = from; j <= i; j++) used.add(j);
  });

  const itemsSum = items.reduce((s, it) => s + it.cents, 0);
  // Total pagado: el que cuadra con artículos + envío − descuentos; si ninguno cuadra, el último del resumen
  const expected = (subtotal ?? itemsSum) + shipping - discount;
  let total = totals.find((t) => Math.abs(t - expected) <= 2) ?? (totals.length ? totals[totals.length - 1] : null);
  if (total == null && subtotal != null) total = expected;
  return { items: items.map(({ title, cents, qty }) => ({ title, cents, qty })), itemsSum, shipping, discount, total,
           date: parseDate(text), orderNo };
}

// Reparte una diferencia (envío, descuentos…) entre los artículos en proporción a su precio, sin perder céntimos
export function distribute(amounts, target) {
  const sum = amounts.reduce((a, b) => a + b, 0);
  if (!sum || target == null) return amounts.slice();
  const raw = amounts.map((a) => (a * target) / sum);
  const out = raw.map(Math.floor);
  let rest = target - out.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { out[i]++; rest--; } });
  return out;
}

// Diccionario de palabras → categoría por defecto (se usa solo si la categoría existe con ese nombre)
const DICT = {
  "casa": ["sarten", "olla", "cazo", "cocina", "cuchill", "vaso", "plato", "taza", "toalla", "sabana", "almohada", "colchon", "edredon", "nordico", "funda nordica", "cortina", "lampara", "bombilla", "mueble", "estanteria", "silla", "mesa", "alfombra", "limpieza", "detergente", "suavizante", "lavavajillas", "friegasuelos", "fregona", "aspirador", "escoba", "bayeta", "organizador", "percha", "regleta", "enchufe", "alargador", "herramienta", "taladro", "destornillador", "tornillo", "pilas", "bateria recargable", "jardin", "planta", "maceta", "cojin", "decoracion", "marco de fotos", "espejo", "papel higienico", "bolsas de basura", "freidora", "cafetera", "tostadora", "microondas", "hervidor", "batidora", "robot de cocina", "termo", "tupper", "hermetico", "estropajo", "ambientador", "vela", "cubo", "ducha", "bano", "grifo", "felpudo", "radiador", "ventilador", "calefactor", "deshumidificador", "purificador", "humidificador", "bombilla inteligente", "enchufe inteligente"],
  "supermercado": ["cafe", "capsula", "te ", "infusion", "galleta", "chocolate", "cereal", "aceite de oliva", "arroz", "pasta ", "conserva", "snack", "frutos secos", "agua mineral", "leche", "bebida", "refresco", "cerveza", "vino", "comida", "alimento", "champu", "gel de ducha", "gel de bano", "desodorante", "pasta de dientes", "dentifrico", "cepillo de dientes", "crema", "maquinilla", "cuchilla", "compresa", "tampon", "panal", "toallitas", "vitamina", "proteina", "suplemento", "pienso", "comida para gato", "comida para perro", "arena para gato", "jabon", "colutorio", "papel de cocina", "servilleta", "panuelos"],
  "ocio": ["libro", "novela", "comic", "manga", "ebook", "kindle", "juego", "videojuego", "ps5", "ps4", "playstation", "nintendo", "switch", "xbox", "lego", "puzzle", "juguete", "pelicula", "blu-ray", "dvd", "vinilo", "cd ", "musica", "cartas", "balon", "pelota", "raqueta", "esterilla", "yoga", "mancuerna", "pesas", "bicicleta estatica", "deporte", "camping", "tienda de campana", "pintura", "manualidad", "acuarela", "instrumento", "guitarra", "auriculares", "altavoz", "netflix", "spotify", "suscripcion"],
  "transporte": ["coche", "moto", "bici", "bicicleta", "casco", "neumatico", "rueda", "aceite de motor", "limpiaparabrisas", "escobilla", "soporte movil coche", "cargador de coche", "patinete", "dashcam", "parasol coche", "alfombrilla coche", "anticongelante"],
  "viajes": ["maleta", "equipaje", "mochila de viaje", "adaptador de viaje", "adaptador universal", "almohada de viaje", "neceser", "guia de viaje", "bascula de equipaje", "candado tsa", "organizador de maleta"],
  "facturas": ["recarga", "tarifa", "seguro"],
};
// Sugiere la categoría de un artículo: primero vuestras reglas, luego el diccionario, y si no, "Otros"
export function suggestCategory(title, categories, matchRule) {
  const active = categories.filter((c) => c.kind === "expense" && !c.archived);
  const r = matchRule ? matchRule(title) : null;
  if (r && active.some((c) => c.id === r.category_id)) return { id: r.category_id, why: `regla «${r.pattern}»` };
  const t = ` ${norm(title)} `;
  let best = null;
  for (const c of active) {
    const name = norm(c.name);
    const words = [...(DICT[name] || [])];
    if (t.includes(` ${name} `)) words.push(name);
    for (const w of words) {
      if (t.includes(w) && (!best || w.length > best.len)) best = { id: c.id, len: w.length, word: w.trim() };
    }
  }
  if (best) return { id: best.id, why: `contiene «${best.word}»` };
  const otros = active.find((c) => norm(c.name) === "otros") || active[active.length - 1];
  return otros ? { id: otros.id, why: null } : { id: null, why: null };
}

// Texto de un PDF (facturas de Amazon): se reconstruyen las líneas por su posición vertical
export async function pdfToText(file) {
  const pdfjs = await import("./vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const pages = [];
  for (let p = 1; p <= Math.min(doc.numPages, 10); p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4];
      let row = rows.find((r) => Math.abs(r.y - y) < 3);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    pages.push(rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((q) => q.s).join(" ").replace(/\s+/g, " ").trim()).join("\n"));
  }
  return pages.join("\n");
}
