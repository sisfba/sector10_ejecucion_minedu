/* Ejecución presupuestal Sector 10 — versión celular.
   Lee los datos resumidos de Supabase (funciones mv_*) con la sesión del usuario. */
"use strict";

const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});
const $ = (s) => document.querySelector(s);
const M = 1e6;
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];
const COLORES_ANIO = ["#F59E0B", "#2563EB", "#DC2626"]; // antepenúltimo ámbar, penúltimo azul, actual rojo
const NIVELES = ["Genérica", "Subgenérica", "Subgenérica detalle", "Específica", "Específica detalle"];
const GRUPOS = { "": "Todo el Sector Educación", U: "Universidades", M: "MINEDU y organismos públicos",
  R: "Gobiernos regionales (educación)" };
const PLIEGO_CC = "010"; // pliego cuyas metas tienen oficina y centro de costo
const esPliegoGR = (p) => String(p || "").startsWith("4"); // pliegos 4xx = gobiernos regionales

const estado = {
  anio: null, grupo: "", pliego: null, ue: null, oficina: null, cc: null,
  anios: [], cortes: {}, cortesGR: {}, pliegos: [], ues: [], ccs: [],
  vista: "resumen", ruta: [], entVista: "pliegos", cache: new Map(),
};
let graficos = [];

// ------------------------------------------------------------------ utilidades
const mill = (x) => (x / M).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (x) => (x == null || !isFinite(x) ? "—" : (x * 100).toFixed(1) + "%");
const div = (a, b) => (b ? a / b : null);
const sem = (x) => (x == null ? "" : x >= 0.8 ? "v" : x >= 0.7 ? "a" : "r");
const colorSem = (x) => (x == null ? "#94A3B8" : x >= 0.8 ? "#16A34A" : x >= 0.7 ? "#F59E0B" : "#DC2626");
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fecha = (iso) => (iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(2, 4) : "");

function cargando(si) { $("#cargando").hidden = !si; }

async function rpc(fn, args) {
  const clave = fn + JSON.stringify(args);
  if (estado.cache.has(clave)) return estado.cache.get(clave);
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw error;
  estado.cache.set(clave, data);
  return data;
}

// centros de costo elegidos (los de la oficina, o uno solo); null = sin filtro
function ccElegidos() {
  if (estado.cc != null) return [estado.cc];
  if (estado.oficina) return estado.ccs.filter((c) => c.oficina === estado.oficina).map((c) => c.cc);
  return null;
}
function filtros(extra = {}) {
  const f = { p_pliego: estado.pliego || null, p_sec: estado.ue || null, p_grupo: estado.grupo || null, ...extra };
  const cc = ccElegidos();
  if (cc) f.p_cc = cc;
  return f;
}
const nombreUe = (u) => (u.ejecutora ? u.ejecutora + "-" : "") + u.nombre;
function nombreOrg() {
  if (estado.cc != null) return (estado.ccs.find((c) => c.cc === estado.cc) || {}).centro_costo || "";
  return estado.oficina || "";
}

function nombreAmbito() {
  const org = nombreOrg();
  const base = nombreAmbitoBase();
  return org ? `${base} · ${org}` : base;
}
function nombreAmbitoBase() {
  if (estado.ue) { const u = estado.ues.find((x) => x.sec_ejec === estado.ue); return u ? nombreUe(u) : estado.ue; }
  if (estado.pliego) return (estado.pliegos.find((p) => p.pliego === estado.pliego) || {}).nombre || estado.pliego;
  return GRUPOS[estado.grupo];
}

function limpiarGraficos() { graficos.forEach((g) => g.destroy()); graficos = []; }

// ------------------------------------------------------------------ sesión
async function iniciar() {
  sb.auth.onAuthStateChange((evento) => {
    if (evento === "PASSWORD_RECOVERY") mostrarCambioClave();
  });
  const hash = location.hash || "";
  const { data } = await sb.auth.getSession();
  if (data.session && /type=(invite|recovery)/.test(hash)) return mostrarCambioClave();
  if (data.session) return entrar(data.session);
  $("#pantalla-login").hidden = false;
}

function mostrarCambioClave() {
  $("#pantalla-login").hidden = true; $("#app").hidden = true; $("#pantalla-clave").hidden = false;
}

$("#form-clave").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $("#c-clave").value });
  if (error) { $("#c-error").textContent = "No se pudo guardar: " + error.message; $("#c-error").hidden = false; return; }
  history.replaceState(null, "", location.pathname);
  $("#pantalla-clave").hidden = true;
  const { data } = await sb.auth.getSession();
  entrar(data.session);
});

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#l-error"); err.hidden = true; cargando(true);
  const { data, error } = await sb.auth.signInWithPassword({ email: $("#l-correo").value.trim(), password: $("#l-clave").value });
  cargando(false);
  if (error) {
    err.textContent = /invalid/i.test(error.message) ? "Correo o contraseña incorrectos." : error.message;
    err.hidden = false; return;
  }
  entrar(data.session);
});

$("#l-olvido").addEventListener("click", async () => {
  const correo = $("#l-correo").value.trim();
  const err = $("#l-error");
  if (!correo) { err.textContent = "Escriba su correo y vuelva a pulsar «¿Olvidó su contraseña?»."; err.className = "error"; err.hidden = false; return; }
  await sb.auth.resetPasswordForEmail(correo, { redirectTo: location.origin + location.pathname });
  err.textContent = "Si el correo está registrado, recibirá un enlace para definir una nueva contraseña.";
  err.className = "ok"; err.hidden = false;
});

async function entrar(sesion) {
  $("#pantalla-login").hidden = true; $("#pantalla-clave").hidden = true; $("#app").hidden = false;
  $("#menu-usuario").textContent = sesion.user.email;
  try { localStorage && Object.assign(estado, JSON.parse(localStorage.getItem("ambito") || "{}")); } catch (_) {}
  cargando(true);
  try {
    await cargarCortes();
    await cargarCatalogos();
    pintarCabecera();
    await mostrar(estado.vista);
    marcarNuevos();
  } catch (e) { $("#vista").innerHTML = `<p class="vacio">No se pudieron leer los datos.<br>${esc(e.message)}</p>`; }
  cargando(false);
}

async function cargarCortes() {
  const { data, error } = await sb.from("mv_corte").select("anio, fecha_corte, actualizado").order("anio", { ascending: false });
  if (error) throw error;
  estado.anios = data.map((r) => r.anio);
  estado.cortes = Object.fromEntries(data.map((r) => [r.anio, r]));
  if (!estado.anios.includes(estado.anio)) estado.anio = estado.anios[0] || null;
  const gr = await sb.from("mv_corte_ambito").select("anio, fecha_corte").eq("ambito", "GR");
  estado.cortesGR = gr.error ? {} : Object.fromEntries((gr.data || []).map((r) => [r.anio, r]));
}

// el ámbito elegido es de gobiernos regionales (su fecha de corte es la de la descarga GR)
const ambitoGR = () => estado.grupo === "R" || esPliegoGR(estado.pliego);
const corteDe = (anio) => (ambitoGR() ? estado.cortesGR : estado.cortes)[anio];

async function cargarCatalogos() {
  const [p, u, c] = await Promise.all([
    sb.from("mv_pliego").select("pliego, nombre").eq("anio", estado.anio).order("pliego"),
    sb.from("mv_ejecutora").select("*").eq("anio", estado.anio).order("sec_ejec"),
    sb.from("mv_centro_costo").select("cc, centro_costo, abreviatura, oficina, dependencia, ues").eq("anio", estado.anio).order("cc"),
  ]);
  estado.pliegos = p.data || []; estado.ues = (u.data || []).sort((a, b) => nombreUe(a).localeCompare(nombreUe(b), "es"));
  estado.ccs = c.error ? [] : c.data || [];   // si la tabla aún no existe en la nube, la app sigue sin oficinas
  if (estado.pliego && !estado.pliegos.some((x) => x.pliego === estado.pliego)) estado.pliego = null;
  if (estado.ue && !estado.ues.some((x) => x.sec_ejec === estado.ue)) estado.ue = null;
  if (estado.oficina && !estado.ccs.some((x) => x.oficina === estado.oficina)) estado.oficina = null;
  if (estado.cc != null && !estado.ccs.some((x) => x.cc === estado.cc && x.oficina === estado.oficina)) estado.cc = null;
}

function guardarAmbito() {
  try { localStorage.setItem("ambito", JSON.stringify({ anio: estado.anio, grupo: estado.grupo, pliego: estado.pliego, ue: estado.ue,
    oficina: estado.oficina, cc: estado.cc, vista: estado.vista })); } catch (_) {}
}

function pintarCabecera() {
  $("#btn-ambito").textContent = `${nombreAmbito()} · ${estado.anio ?? ""}`;
  const c = corteDe(estado.anio);
  const org = estado.ccs.find((x) => (estado.cc != null ? x.cc === estado.cc : x.oficina === estado.oficina));
  const dep = org && (estado.oficina || estado.cc != null) ? `Dependencia: ${org.dependencia} · ` : "";
  $("#corte").textContent = c ? `${dep}Fuente: SIAF-SP al ${fecha(c.fecha_corte)} · millones de S/` : "Sin datos cargados todavía.";
}

// ------------------------------------------------------------------ menú y ámbito
$("#btn-menu").addEventListener("click", (e) => { e.stopPropagation(); $("#menu").hidden = !$("#menu").hidden; });
document.addEventListener("click", () => { $("#menu").hidden = true; });
$("#btn-salir").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
$("#btn-actualizar").addEventListener("click", async () => {
  estado.cache.clear(); cargando(true);
  await cargarCortes(); await cargarCatalogos(); pintarCabecera(); await mostrar(estado.vista); cargando(false);
});

function opcionesPliego() {
  const s = $("#f-pliego");
  const grupos = Object.entries(GRUPOS).map(([k, v]) => `<option value="g:${k}">${v}</option>`).join("");
  const op = (lista) => lista.map((p) => `<option value="p:${p.pliego}">${esc(p.pliego)} ${esc(p.nombre)}</option>`).join("");
  const sector = estado.pliegos.filter((p) => !esPliegoGR(p.pliego));
  const regiones = estado.pliegos.filter((p) => esPliegoGR(p.pliego));
  s.innerHTML = `<optgroup label="Agrupaciones">${grupos}</optgroup><optgroup label="Pliegos del Sector Educación">${op(sector)}</optgroup>` +
    (regiones.length ? `<optgroup label="Gobiernos regionales">${op(regiones)}</optgroup>` : "");
  s.value = estado.pliego ? "p:" + estado.pliego : "g:" + estado.grupo;
}
function opcionesUe() {
  const v = $("#f-pliego").value;
  const s = $("#f-ue");
  if (!v.startsWith("p:")) { s.innerHTML = `<option value="">Todas</option>`; s.disabled = true; return; }
  const lista = estado.ues.filter((u) => u.pliego === v.slice(2));
  s.disabled = lista.length < 2;
  s.innerHTML = `<option value="">Todas (pliego consolidado)</option>` +
    lista.map((u) => `<option value="${u.sec_ejec}">${esc(nombreUe(u))}</option>`).join("");
  s.value = estado.ue && lista.some((u) => u.sec_ejec === estado.ue) ? estado.ue : "";
}

// Oficina y centro de costo (solo pliego 010): la dependencia se muestra al costado
function ccsDisponibles() {
  const v = $("#f-pliego").value, ue = $("#f-ue").value;
  if (v !== "p:" + PLIEGO_CC) return [];
  return estado.ccs.filter((c) => !ue || (c.ues || []).includes(ue));
}
function opcionesOrg(oficina = estado.oficina, cc = estado.cc) {
  const lista = ccsDisponibles();
  const caja = $("#f-org");
  caja.hidden = lista.length < 2;
  if (caja.hidden) { $("#f-oficina").innerHTML = ""; $("#f-cc").innerHTML = ""; $("#f-dep").hidden = true; return; }
  const deps = [...new Set(lista.map((c) => c.dependencia))].sort((a, b) => a.localeCompare(b, "es"));
  const so = $("#f-oficina");
  so.innerHTML = `<option value="">Todas las oficinas</option>` + deps.map((d) => {
    const ofs = [...new Set(lista.filter((c) => c.dependencia === d).map((c) => c.oficina))].sort((a, b) => a.localeCompare(b, "es"));
    return `<optgroup label="${esc(d)}">${ofs.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}</optgroup>`;
  }).join("");
  so.value = oficina && lista.some((c) => c.oficina === oficina) ? oficina : "";
  const delOf = lista.filter((c) => c.oficina === so.value);
  const sc = $("#f-cc");
  sc.disabled = !so.value || delOf.length < 2;
  sc.innerHTML = `<option value="">${so.value ? "Todos los centros de costo" : "Elija primero una oficina"}</option>` +
    delOf.map((c) => `<option value="${c.cc}">${esc(c.abreviatura && c.abreviatura.toUpperCase() !== c.centro_costo.toUpperCase()
      ? c.abreviatura + " · " + c.centro_costo : c.centro_costo)}</option>`).join("");
  sc.value = cc != null && delOf.some((c) => c.cc === cc) ? String(cc) : "";
  const elegido = delOf[0];
  $("#f-dep").hidden = !elegido;
  if (elegido) $("#f-dep").innerHTML = `<b>Dependencia</b>${esc(elegido.dependencia)}`;
}

// ------------------------------------------------------------------ buscador de entidades (pliegos y UEs)
const normal = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
let resultados = [];

function buscarEntidades(texto) {
  const palabras = normal(texto).split(/\s+/).filter(Boolean);
  if (!palabras.length || normal(texto).trim().length < 2) return [];
  const coincide = (t) => { const n = normal(t); return palabras.every((p) => n.includes(p)); };
  const nombrePliego = Object.fromEntries(estado.pliegos.map((p) => [p.pliego, p.nombre]));
  const pl = estado.pliegos.filter((p) => coincide(`${p.pliego} ${p.nombre}`))
    .map((p) => ({ tipo: "Pliego", pliego: p.pliego, ue: null, nombre: `${p.pliego} ${p.nombre}`,
      sub: esPliegoGR(p.pliego) ? "Gobierno regional" : "Sector Educación" }));
  // la UE también se encuentra por el nombre de su pliego ("puno ugel")
  const ue = estado.ues.filter((u) => coincide(`${u.ejecutora || ""} ${u.sec_ejec} ${u.nombre} ${nombrePliego[u.pliego] || ""}`))
    .map((u) => ({ tipo: "UE", pliego: u.pliego, ue: u.sec_ejec, nombre: nombreUe(u),
      sub: `Pliego ${u.pliego} ${nombrePliego[u.pliego] || ""}` }));
  return [...pl, ...ue];
}

function pintarResultados() {
  const caja = $("#f-resultados");
  const texto = $("#f-buscar").value;
  resultados = buscarEntidades(texto);
  if (normal(texto).trim().length < 2) { caja.hidden = true; caja.innerHTML = ""; return; }
  const max = 40;
  caja.innerHTML = resultados.length
    ? resultados.slice(0, max).map((r, i) => `<button type="button" data-i="${i}"><span class="tipo">${r.tipo}</span>${esc(r.nombre)}` +
        `<small>${esc(r.sub)}</small></button>`).join("") +
      (resultados.length > max ? `<div class="vacio-b">${resultados.length - max} resultados más: escriba más letras.</div>` : "")
    : `<div class="vacio-b">No se encontró ninguna entidad con «${esc(texto)}».</div>`;
  caja.hidden = false;
}

function elegirResultado(r) {
  $("#f-pliego").value = "p:" + r.pliego;
  opcionesUe();
  if (r.ue) $("#f-ue").value = r.ue;
  opcionesOrg();
  $("#f-buscar").value = ""; $("#f-resultados").hidden = true;
  $("#f-aplicar").focus();
}

$("#f-buscar").addEventListener("input", pintarResultados);
$("#f-buscar").addEventListener("keydown", (e) => {   // Enter elige el primer resultado (no cierra el diálogo)
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (resultados.length) elegirResultado(resultados[0]);
});
$("#f-resultados").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]");
  if (b) elegirResultado(resultados[+b.dataset.i]);
});

$("#btn-ambito").addEventListener("click", () => {
  $("#f-anio").innerHTML = estado.anios.map((a) => `<option>${a}</option>`).join("");
  $("#f-anio").value = estado.anio;
  $("#f-buscar").value = ""; $("#f-resultados").hidden = true;
  opcionesPliego(); opcionesUe(); opcionesOrg();
  $("#dlg-ambito").showModal();
});
$("#f-pliego").addEventListener("change", () => { opcionesUe(); opcionesOrg(); });
$("#f-ue").addEventListener("change", () => opcionesOrg($("#f-oficina").value || null, null));
$("#f-oficina").addEventListener("change", () => opcionesOrg($("#f-oficina").value || null, null));
$("#f-anio").addEventListener("change", async () => {
  estado.anio = +$("#f-anio").value; await cargarCatalogos(); opcionesPliego(); opcionesUe(); opcionesOrg();
  if (!$("#f-resultados").hidden) pintarResultados();
});
$("#dlg-ambito").addEventListener("close", async () => {
  if ($("#dlg-ambito").returnValue !== "ok") return;
  const v = $("#f-pliego").value;
  estado.grupo = v.startsWith("g:") ? v.slice(2) : "";
  estado.pliego = v.startsWith("p:") ? v.slice(2) : null;
  estado.ue = estado.pliego ? $("#f-ue").value || null : null;
  const conOrg = !$("#f-org").hidden;
  estado.oficina = conOrg ? $("#f-oficina").value || null : null;
  estado.cc = conOrg && $("#f-cc").value ? +$("#f-cc").value : null;
  estado.anio = +$("#f-anio").value;
  estado.ruta = [];
  guardarAmbito(); pintarCabecera();
  cargando(true); await mostrar(estado.vista); cargando(false);
});

// ------------------------------------------------------------------ navegación
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", async () => {
  cargando(true); await mostrar(b.dataset.vista); cargando(false); window.scrollTo(0, 0);
}));

async function mostrar(vista) {
  estado.vista = vista; guardarAmbito();
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("activo", b.dataset.vista === vista));
  limpiarGraficos();
  if (!estado.anio && vista !== "reportes") { $("#vista").innerHTML = `<p class="vacio">Todavía no hay datos en la nube.</p>`; return; }
  try {
    await { resumen: vResumen, consulta: vConsulta, entidades: vEntidades, historico: vHistorico, reportes: vReportes }[vista]();
  } catch (e) {
    $("#vista").innerHTML = `<p class="vacio">No se pudo leer la información.<br><small>${esc(e.message)}</small></p>`;
  }
}

// ------------------------------------------------------------------ componentes
function kpi(titulo, valor, sub, avance, ancho) {
  const barra = avance == null ? "" :
    `<div class="barra"><div style="width:${Math.max(0, Math.min(avance, 1)) * 100}%;background:${colorSem(avance)}"></div></div>`;
  const borde = avance == null ? "" : `style="border-left-color:${colorSem(avance)}"`;
  return `<div class="kpi${ancho ? " ancho" : ""}" ${borde}><div class="k-t">${titulo}</div><div class="k-v">${valor}</div>` +
    `<div class="k-s">${sub || ""}</div>${barra}</div>`;
}

/* filas: [{nombre, sub?, pim, compromiso, devengado, clave?}] */
function tabla(filas, { titulo = "Concepto", total = true, alPulsar = null } = {}) {
  const t = filas.reduce((a, f) => ({ pim: a.pim + f.pim, compromiso: a.compromiso + f.compromiso, devengado: a.devengado + f.devengado }),
    { pim: 0, compromiso: 0, devengado: 0 });
  const fila = (f, i, clase = "") => {
    const ac = div(f.compromiso, f.pim), ad = div(f.devengado, f.pim);
    const toca = alPulsar && f.clave != null ? " toca" : "";
    return `<div class="fila${clase}${toca}" ${toca ? `data-i="${i}"` : ""}>
      <div class="n"><b>${esc(f.nombre)}</b><small>Pendiente S/ ${mill(f.pim - f.devengado)} M${f.sub ? " · " + esc(f.sub) : ""}</small></div>
      <div class="num">${mill(f.pim)}</div>
      <div class="sem ${sem(ac)}">${pct(ac)}</div><div class="sem ${sem(ad)}">${pct(ad)}</div></div>`;
  };
  const html = `<div class="tabla"><div class="fila cab"><div>${titulo}</div><div class="num">PIM</div>` +
    `<div style="text-align:center">% Comp.</div><div style="text-align:center">% Dev.</div></div>` +
    filas.map((f, i) => fila(f, i)).join("") +
    (total && filas.length > 1 ? fila({ nombre: "TOTAL", ...t }, -1, " total") : "") + `</div>`;
  return { html, conectar: (cont) => {
    if (!alPulsar) return;
    cont.querySelectorAll(".fila.toca").forEach((el) => el.addEventListener("click", () => alPulsar(filas[+el.dataset.i])));
  } };
}

const LEYENDA = `<div class="leyenda">Semáforo (compromiso y devengado):
  <span class="sem v">≥ 80 %</span><span class="sem a">70 % – 79 %</span><span class="sem r">&lt; 70 %</span></div>`;

function curva(canvas, series) {
  const ultimo = series.length - 1;
  graficos.push(new Chart(canvas, {
    type: "line",
    data: {
      labels: MESES,
      datasets: series.map((s, i) => {
        const col = COLORES_ANIO[COLORES_ANIO.length - series.length + i] || "#64748B";
        return { label: String(s.anio), data: s.datos, borderColor: col, backgroundColor: col,
          borderWidth: i === ultimo ? 3.5 : 2, pointRadius: i === ultimo ? 3 : 2, tension: 0.25, spanGaps: false };
      }),
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${(c.parsed.y * 100).toFixed(1)}%` } } },
      scales: { y: { min: 0, max: 1, ticks: { callback: (v) => v * 100 + "%", font: { size: 10 } } },
        x: { ticks: { font: { size: 10 } } } },
    },
  }));
}

function seriesAcumuladas(datos) {
  const corteActual = corteDe(estado.anio)?.fecha_corte;
  const mesCorte = corteActual ? +corteActual.slice(5, 7) : 12;
  return datos.map((r) => {
    let acum = 0;
    const tope = r.anio === estado.anio ? mesCorte : 12;
    return { anio: r.anio, datos: r.m.map((v, i) => (i < tope ? (acum += v) / (r.pim || 1) : null)) };
  });
}

// ------------------------------------------------------------------ vistas
async function vResumen() {
  const anio = estado.anio;
  const anios = estado.anios.filter((a) => a <= anio).slice(0, 3).reverse();
  const [gen, mens] = await Promise.all([
    rpc("mv_por_nivel", { p_anio: anio, p_nivel: 0, ...filtros() }),
    rpc("mv_mensual", { p_anios: anios, ...filtros() }),
  ]);
  if (!gen.length) { $("#vista").innerHTML = `<p class="vacio">No hay presupuesto para este ámbito.</p>`; return; }
  const s = (k) => gen.reduce((a, r) => a + r[k], 0);
  const pim = s("pim"), cert = s("certificado"), comp = s("compromiso"), dev = s("devengado");
  const filas = gen.map((r) => ({ nombre: r.concepto, pim: r.pim, compromiso: r.compromiso, devengado: r.devengado, clave: r.codigo }));
  const t = tabla(filas, { titulo: "Genérica de gasto", alPulsar: (f) => { estado.ruta = [{ codigo: f.clave, nombre: f.nombre }]; mostrar("consulta"); } });
  $("#vista").innerHTML = `
    <div class="kpis">
      ${kpi("PIM", "S/ " + mill(pim) + " M", "PIA y modificaciones")}
      ${kpi("Certificado", pct(div(cert, pim)), "S/ " + mill(cert) + " M", null)}
      ${kpi("Compromiso anual", pct(div(comp, pim)), "S/ " + mill(comp) + " M", div(comp, pim))}
      ${kpi("Devengado", pct(div(dev, pim)), "S/ " + mill(dev) + " M", div(dev, pim))}
      ${kpi("Pendiente de ejecutar", "S/ " + mill(pim - dev) + " M", pct(div(pim - dev, pim)) + " del PIM", null, true)}
    </div>
    <h2>Estado por genérica</h2>${t.html}${LEYENDA}
    <p class="nota">Toque una genérica para ver su detalle.</p>
    <h2>Avance acumulado del devengado</h2>
    <div class="grafico"><canvas id="g-curva"></canvas></div>`;
  t.conectar($("#vista"));
  curva($("#g-curva"), seriesAcumuladas(mens));
}

async function vConsulta() {
  const nivel = estado.ruta.length;
  const prefijo = nivel ? estado.ruta[nivel - 1].codigo : null;
  const datos = await rpc("mv_por_nivel", { p_anio: estado.anio, p_nivel: Math.min(nivel, 4), p_prefijo: prefijo, ...filtros() });
  const puedeBajar = nivel < 4;
  const filas = datos.map((r) => ({ nombre: r.concepto, pim: r.pim, compromiso: r.compromiso, devengado: r.devengado,
    clave: puedeBajar ? r.codigo : null }));
  const migas = [{ codigo: null, nombre: "Todas las genéricas" }, ...estado.ruta]
    .map((m, i) => `<button data-n="${i}" class="${i === nivel ? "actual" : ""}">${esc(i ? m.nombre : m.nombre)}</button>`).join("");
  const t = tabla(filas, { titulo: NIVELES[Math.min(nivel, 4)], total: true,
    alPulsar: puedeBajar ? (f) => { estado.ruta.push({ codigo: f.clave, nombre: f.nombre }); cargando(true); mostrar("consulta").then(() => { cargando(false); scrollTo(0, 0); }); } : null });
  $("#vista").innerHTML = `<div class="migas">${migas}</div>
    ${filas.length ? t.html + LEYENDA : `<p class="vacio">Sin registros.</p>`}
    ${puedeBajar && filas.length ? `<p class="nota">Toque una fila para bajar al siguiente nivel.</p>` : ""}`;
  t.conectar($("#vista"));
  $("#vista").querySelectorAll(".migas button").forEach((b) => b.addEventListener("click", () => {
    estado.ruta = estado.ruta.slice(0, +b.dataset.n); cargando(true); mostrar("consulta").then(() => cargando(false));
  }));
}

async function vEntidades() {
  // Sector o agrupación: pliegos (o UEs); pliego: sus UEs; UE: no aplica
  if (estado.ue) {
    $("#vista").innerHTML = `<p class="vacio">El ámbito actual es una sola unidad ejecutora.<br>Cambie el ámbito para comparar entidades.</p>`;
    return;
  }
  const porPliego = !estado.pliego && estado.entVista === "pliegos";
  const datos = porPliego
    ? await rpc("mv_por_pliego", { p_anio: estado.anio, p_grupo: estado.grupo || null })
    : await rpc("mv_por_ue", { p_anio: estado.anio, p_pliego: estado.pliego || null, p_grupo: estado.grupo || null,
        ...(ccElegidos() ? { p_cc: ccElegidos() } : {}) });
  const filas = datos.map((r) => ({ nombre: r.nombre, sub: porPliego ? "Pliego " + r.pliego : null, pim: r.pim,
    compromiso: r.compromiso, devengado: r.devengado, clave: porPliego ? r.pliego : r.sec_ejec, pliego: r.pliego }));
  const t = tabla(filas, { titulo: porPliego ? "Pliego" : "Unidad ejecutora",
    alPulsar: async (f) => {
      if (porPliego) { estado.pliego = f.clave; estado.grupo = ""; estado.ue = null; estado.oficina = null; estado.cc = null; }
      else { estado.pliego = f.pliego; estado.ue = f.clave; estado.grupo = "";
        const cc = ccElegidos();   // si la oficina / centro de costo no existe en esa UE, se quita el filtro
        if (cc && !estado.ccs.some((c) => cc.includes(c.cc) && (c.ues || []).includes(f.clave))) { estado.oficina = null; estado.cc = null; } }
      guardarAmbito(); pintarCabecera(); cargando(true); await mostrar("resumen"); cargando(false); scrollTo(0, 0);
    } });
  const seg = estado.pliego ? "" : `<div class="segmento">
      <button data-e="pliegos" class="${estado.entVista === "pliegos" ? "activo" : ""}">Por pliego</button>
      <button data-e="ues" class="${estado.entVista === "ues" ? "activo" : ""}">Por unidad ejecutora</button></div>`;
  $("#vista").innerHTML = `${seg}<h2>${porPliego ? "Avance por pliego" : "Avance por unidad ejecutora"}</h2>
    ${t.html}${LEYENDA}<p class="nota">Ordenadas por PIM. Toque una fila para ver su resumen.</p>`;
  t.conectar($("#vista"));
  $("#vista").querySelectorAll(".segmento button").forEach((b) => b.addEventListener("click", async () => {
    estado.entVista = b.dataset.e; cargando(true); await mostrar("entidades"); cargando(false);
  }));
}

async function vHistorico() {
  const anios = estado.anios.filter((a) => a <= estado.anio).slice(0, 3).reverse();
  const porAnio = await Promise.all(anios.map((a) => rpc("mv_por_nivel", { p_anio: a, p_nivel: 0, ...filtros() })));
  const codigos = [...new Set(porAnio.flat().map((r) => r.codigo))].sort((a, b) => +a.split(".")[1] - +b.split(".")[1]);
  const nombre = Object.fromEntries(porAnio.flat().map((r) => [r.codigo, r.concepto]));
  const totales = porAnio.map((d) => ({ pim: d.reduce((a, r) => a + r.pim, 0), dev: d.reduce((a, r) => a + r.devengado, 0) }));
  const cab = anios.map((a) => `<div style="text-align:center">Av. ${a}</div>`).join("");
  const celdas = (cod) => porAnio.map((d) => {
    const r = d.find((x) => x.codigo === cod); const av = r ? div(r.devengado, r.pim) : null;
    return `<div class="sem ${sem(av)}">${pct(av)}</div>`;
  }).join("");
  const filaPend = (cod) => { const r = porAnio[porAnio.length - 1].find((x) => x.codigo === cod); return r ? mill(r.pim - r.devengado) : "—"; };
  const grid = `style="grid-template-columns:minmax(0,1fr) ${anios.map(() => "58px").join(" ")}"`;
  const tarjetas = anios.map((a, i) => kpi(`Pendiente ${a}`, "S/ " + mill(totales[i].pim - totales[i].dev) + " M",
    `Avance ${pct(div(totales[i].dev, totales[i].pim))}`, div(totales[i].dev, totales[i].pim), anios.length === 3 && i === 2)).join("");
  $("#vista").innerHTML = `<div class="kpis">${tarjetas}</div>
    <h2>Avance del devengado por genérica</h2>
    <div class="tabla"><div class="fila cab" ${grid}><div>Genérica</div>${cab}</div>
      ${codigos.map((c) => `<div class="fila" ${grid}><div class="n"><b>${esc(nombre[c])}</b><small>Pendiente ${anios[anios.length - 1]}: S/ ${filaPend(c)} M</small></div>${celdas(c)}</div>`).join("")}
      <div class="fila total" ${grid}><div class="n"><b>TOTAL</b></div>${totales.map((t) => { const av = div(t.dev, t.pim); return `<div class="sem ${sem(av)}">${pct(av)}</div>`; }).join("")}</div>
    </div>${LEYENDA}
    <p class="nota">Pendiente = PIM − devengado. El año en curso se mide a la fecha de corte.</p>
    <h2>PIM y devengado por año (millones)</h2>
    <div class="grafico"><canvas id="g-barras"></canvas></div>`;
  graficos.push(new Chart($("#g-barras"), {
    type: "bar",
    data: { labels: anios.map(String), datasets: [
      { label: "PIM", data: totales.map((t) => t.pim / M), backgroundColor: "#9CC9E8", borderRadius: 6 },
      { label: "Devengado", data: totales.map((t) => t.dev / M), backgroundColor: "#173A6B", borderRadius: 6 }] },
    options: { responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: "bottom", labels: { boxWidth: 12 } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: S/ ${c.parsed.y.toLocaleString("en-US", { maximumFractionDigits: 2 })} M` } } },
      scales: { y: { ticks: { callback: (v) => v.toLocaleString("en-US") } } } },
  }));
}

// ------------------------------------------------------------------ reportes descargables
// El Sistema de Seguimiento sube la última versión de cada reporte (PDF y PowerPoint) a la tabla mv_reporte;
// cada envío reemplaza al anterior. Aquí se lista sin el contenido y se baja solo el archivo que se pide.
const VISTO = "rep-visto";
const tam = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.round(b / 1024) + " KB");
const fechaHora = (iso) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit" });

async function listaReportes() {
  const { data, error } = await sb.from("mv_reporte")
    .select("clave, formato, titulo, descripcion, nombre, fecha_corte, tamano, actualizado").order("clave");
  if (error) throw error;
  return data || [];
}

// punto rojo en la pestaña si hay un reporte más nuevo que el último que se abrió
async function marcarNuevos() {
  try {
    const lista = await listaReportes();
    const ultimo = lista.reduce((a, r) => (r.actualizado > a ? r.actualizado : a), "");
    $("#nuevo-rep").hidden = !ultimo || ultimo <= (localStorage.getItem(VISTO) || "");
  } catch (_) {}
}

async function descargarReporte(clave, formato, abrir) {
  cargando(true);
  try {
    const { data, error } = await sb.from("mv_reporte").select("nombre, contenido")
      .eq("clave", clave).eq("formato", formato).single();
    if (error) throw error;
    const bin = atob(data.contenido), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const tipo = formato === "pdf" ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    const archivo = new File([bytes], data.nombre, { type: tipo });
    if (!abrir && navigator.canShare && navigator.canShare({ files: [archivo] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [archivo], title: data.nombre }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    const url = URL.createObjectURL(archivo);
    if (abrir) { window.open(url, "_blank"); }
    else { const a = document.createElement("a"); a.href = url; a.download = data.nombre; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    alert("No se pudo descargar el reporte: " + (e.message || e));
  } finally { cargando(false); }
}

async function vReportes() {
  const lista = await listaReportes();
  if (!lista.length) { $("#vista").innerHTML = `<p class="vacio">Todavía no hay reportes publicados.</p>`; return; }
  const visto = localStorage.getItem(VISTO) || "";
  const grupos = {};
  lista.forEach((r) => (grupos[r.clave] = grupos[r.clave] || []).push(r));
  $("#vista").innerHTML = `<h2>Reportes para descargar</h2>` + Object.values(grupos).map((rs) => {
    const r0 = rs[0], ultimo = rs.reduce((a, r) => (r.actualizado > a ? r.actualizado : a), "");
    const botones = rs.sort((a, b) => a.formato.localeCompare(b.formato)).map((r) => `
      <div class="rep-arch">
        <div><b>${r.formato === "pdf" ? "PDF" : "PowerPoint"}</b><small>${tam(r.tamano)}</small></div>
        ${r.formato === "pdf" ? `<button class="btn-sec" data-c="${esc(r.clave)}" data-f="pdf" data-abrir="1" type="button">Ver</button>` : ""}
        <button class="btn-prim" data-c="${esc(r.clave)}" data-f="${esc(r.formato)}" type="button">⇩ Descargar</button>
      </div>`).join("");
    return `<div class="rep">
      <div class="rep-t">${esc(r0.titulo)}${ultimo > visto ? ' <span class="nuevo">Nuevo</span>' : ""}</div>
      <div class="rep-d">${esc(r0.descripcion || "")}</div>
      <div class="rep-f">Datos al <b>${fecha(r0.fecha_corte)}</b> · actualizado el ${fechaHora(ultimo)}</div>
      ${botones}</div>`;
  }).join("") + `<p class="nota">Siempre se muestra la última versión: el sistema la reemplaza cada vez que se actualizan los datos.</p>`;
  const ultimo = lista.reduce((a, r) => (r.actualizado > a ? r.actualizado : a), "");
  localStorage.setItem(VISTO, ultimo); $("#nuevo-rep").hidden = true;
  $("#vista").querySelectorAll(".rep-arch button").forEach((b) =>
    b.addEventListener("click", () => descargarReporte(b.dataset.c, b.dataset.f, !!b.dataset.abrir)));
}

// ------------------------------------------------------------------ arranque
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
iniciar();
