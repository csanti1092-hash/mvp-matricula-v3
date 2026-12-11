// Rol Estudiante: App móvil simulada (izquierda) + "detrás de escena" en vivo (derecha).
// v4: login por alumno (Cognito), carrito con varios cursos, horario semanal con cruces y una sola boleta.
// Flujo: oferta con cupos en tiempo real -> carrito + horario -> reserva (SAGA) -> un pago (Azure) -> constancia.
import { $, $$, esc, hora, soles, duracion, haceCuanto, toast, api, pagarBoleta, chipNube, NUBE_EVENTO, LOGIN, sesion, tieneGrupo } from "./comun.js";
import { dibujarSaga } from "./saga.js";
import { problemasCarrito, grillaSemanal } from "./horario.js";

const PERFILES = [
  { codigo: "20231001", nombre: "Ana Torres", nota: "Regular · sin deudas", color: "#0e9f9a" },
  { codigo: "20231002", nombre: "Bruno Díaz", nota: "Tiene deuda vencida", color: "#c77700" },
  { codigo: "20231003", nombre: "Carmen Ríos", nota: "Le falta el prerrequisito ISW-201", color: "#6b5bd2" },
  { codigo: "20231004", nombre: "Diego Huamán", nota: "Estudiante inactivo", color: "#d14343" },
];
const MAX_CURSOS = 6;
const MODALIDAD = { P: "Presencial", V: "Virtual", H: "Híbrida", PRESENCIAL: "Presencial", VIRTUAL: "Virtual", HIBRIDA: "Híbrida", Presencial: "Presencial", Virtual: "Virtual", Hibrida: "Híbrida", "Híbrida": "Híbrida" };
const PASOS = [
  ["MatriculaSolicitada", "Solicitud recibida", "API de Canal Móvil · AWS"],
  ["ReservaCreada", "Cupos reservados", "Reserva con vencimiento · DynamoDB"],
  ["BoletaGenerada", "Boleta única generada", "Pagos Digitales · Azure"],
  ["PagoConfirmado", "Pago confirmado", "Pasarela → AWS por evento"],
  ["MatriculaConfirmada", "Matrícula registrada", "Sistema Académico"],
  ["AltaLmsRealizada", "Acceso al aula virtual", "LMS · cola FIFO con reintentos"],
];
const TERMINALES = new Set(["COMPLETADA", "VENCIDA", "LIBERADA", "RECHAZADA", "DEVUELTA"]);
const ACTIVOS = new Set(["SOLICITADA", "RESERVADA", "BOLETA_GENERADA", "PAGADA", "MATRICULADA", "COMPLETADA"]);
const FALLAS = {
  VENCIDA: ["⏱", "Tu reserva venció", "No se recibió el pago a tiempo. Los cupos volvieron a quedar libres para otros estudiantes."],
  LIBERADA: ["↩", "Reserva liberada", "El pago no se completó y los cupos se liberaron."],
  RECHAZADA: ["✕", "No había cupo", "Otro estudiante tomó el último cupo un instante antes. No se te cobró nada."],
  DEVUELTA: ["↩", "Pago devuelto", "El Sistema Académico rechazó la matrícula; la SAGA compensó: devolvió tu pago y liberó los cupos."],
  PAGO_RECHAZADO: ["✕", "Pago rechazado", "El banco rechazó el pago. Los cupos se liberan automáticamente."],
};
const EXPLICA = {
  MatriculaSolicitada: "La API de Canal validó requisitos y cruces de cada curso e inició UNA SAGA en Step Functions para todo el carrito (un doble clic no crea otra).",
  ReservaCreada: "ReservarCupo descontó un cupo por curso con escrituras condicionales en DynamoDB. Si alguno ya no tenía cupo, se reservó el resto (matrícula parcial).",
  BoletaGenerada: "Pagos Digitales en Azure creó una sola boleta con el detalle de los cursos y guardó el evento en su Outbox en la misma transacción.",
  PagoConfirmado: "La pasarela confirmó el pago; el Outbox de Azure publicó el evento y AWS lo recibió con consumidor idempotente.",
  PagoRechazado: "El banco rechazó el pago; la SAGA ejecuta la compensación LiberarCupo para todos los cursos.",
  MatriculaConfirmada: "El Adaptador anticorrupción registró cada curso en el Sistema Académico (protegido con circuit breaker).",
  AltaLmsRealizada: "La cola FIFO entregó el alta al LMS de todos los cursos (reintentos con backoff y DLQ si falla).",
  ReservaLiberada: "Compensación: los cupos volvieron a la oferta.",
  DevolucionSolicitada: "Compensación: se pidió a Azure la devolución del pago (total o solo de los cursos rechazados).",
  DevolucionRealizada: "Compensación: Azure devolvió el pago.",
  EventoDuplicadoIgnorado: "Un evento repetido llegó y se ignoró: consumidor idempotente.",
  AltaLmsReintento: "El LMS no respondió: se reintenta con backoff.",
};
// Tarjetas de prueba de la pasarela simulada.
const TARJETAS = {
  "4111111111111111": { resultado: "APROBADO", marca: "Visa" },
  "5555555555554444": { resultado: "APROBADO", marca: "Mastercard" },
  "4000000000000002": { resultado: "RECHAZADO", marca: "Visa", motivo: "Fondos insuficientes" },
  "4000000000000069": { resultado: "RECHAZADO", marca: "Visa", motivo: "Tarjeta vencida" },
  "4000002760003184": { resultado: "3DS", marca: "Visa" },
};

const marcaDe = (n) => (/^4/.test(n) ? "Visa" : /^5[1-5]/.test(n) ? "Mastercard" : /^3[47]/.test(n) ? "Amex" : "Tarjeta");
const luhn = (n) => {
  let s = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    s += d;
  }
  return n.length >= 13 && s % 10 === 0;
};
const nuevaClave = () => (crypto.randomUUID ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(16).slice(2)}`);
const iniciales = (n) => n.split(" ").map((x) => x[0]).join("").slice(0, 2);

export function montarEstudiante(raiz) {
  // Un alumno que inició sesión opera solo con su código; Operaciones TI puede elegir un estudiante de prueba.
  const s0 = sesion();
  const propio = LOGIN && s0 && !tieneGrupo("operaciones") ? { codigo: s0.usuario, nombre: s0.nombre, nota: "Sesión iniciada", color: "#0e9f9a" } : null;
  const st = {
    perfil: propio, vista: propio ? "oferta" : "perfiles", oferta: [], ofertaMeta: null, previos: new Map(), cambiados: new Set(),
    filtro: "Todas", texto: "", seccion: null, eleg: null, enviando: false, claves: new Map(),
    carrito: [], elegs: new Map(), historial: [], m: null, traza: null, saga: null, medio: "TARJETA", pago: null, ultimaLecturaMs: null,
  };
  const timers = [];
  const cada = (fn, ms) => timers.push(setInterval(fn, ms));
  let vivo = true; // al salir de la pantalla (cerrar sesión) las respuestas pendientes ya no pintan

  raiz.innerHTML = `
    <div class="titulo-vista">
      <div><h1>App móvil del estudiante</h1><p>A la izquierda lo que ve el estudiante; a la derecha, lo que ocurre en las tres nubes en ese momento.</p></div>
    </div>
    <div class="escenario">
      <div class="telefono"><div class="pantalla">
        <div class="estado-tel"><span id="t-hora"></span><span>5G ▮▮▮ 92%</span></div>
        <div id="t-cab"></div>
        <div class="app-cuerpo" id="t-cuerpo"></div>
        <div class="carrito-barra oculto" id="t-barra"></div>
        <nav class="app-nav cuatro oculto" id="t-nav">
          <button data-ir="oferta"><span>📚</span>Cursos</button>
          <button data-ir="carrito"><span>🛒</span>Carrito <b class="globo oculto" id="t-globo"></b></button>
          <button data-ir="matricula"><span>🧾</span>Mi matrícula</button>
          <button data-ir="miscursos"><span>📅</span>Mi horario</button>
        </nav>
      </div></div>
      <div class="escena">
        <div class="panel"><h2>Recorrido de la SAGA <small>Step Functions · en vivo</small></h2><div id="e-saga"></div></div>
        <div class="panel"><h2>Eventos entre nubes <small id="e-corr"></small></h2><div id="e-que" class="aviso info oculto"></div><ul class="feed" id="e-feed"><li class="vacio" style="display:block">Arma tu carrito y reserva para ver los eventos.</li></ul></div>
        <div class="panel"><h2>Lectura de la oferta <small>CQRS</small></h2><div id="e-cqrs" class="meta">La App lee la vista materializada; ninguna consulta de campaña llega al Sistema Académico.</div></div>
      </div>
    </div>`;

  const cuerpo = $("#t-cuerpo", raiz);
  const reloj = () => { $("#t-hora", raiz).textContent = new Date().toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); };
  reloj(); cada(reloj, 20000);

  $$("#t-nav button", raiz).forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.ir === "matricula" && !st.m) return toast("Aún no tienes una matrícula en curso");
    if (b.dataset.ir === "miscursos") cargarHistorial();
    ir(b.dataset.ir);
  }));

  function ir(vista) { const cambia = st.vista !== vista; st.vista = vista; pintar(); if (cambia) cuerpo.scrollTop = 0; }

  // ------------------------------------------------------------------ carrito
  const enCarrito = (id) => st.carrito.some((s) => s.seccionId === id);
  const total = () => st.carrito.reduce((a, s) => a + Number(s.precio || 0), 0);
  const creditos = () => st.carrito.reduce((a, s) => a + Number(s.creditos || 0), 0);
  const yaTiene = () => {
    const ids = new Set();
    for (const h of st.historial) {
      if (!ACTIVOS.has(h.estado || "SOLICITADA")) continue;
      for (const sid of h.seccionesMatriculadas || h.seccionesReservadas || h.secciones || [h.seccionId]) if (sid) ids.add(sid);
    }
    return [...ids].map((id) => st.oferta.find((o) => o.seccionId === id)).filter(Boolean);
  };
  const problemas = () => problemasCarrito(st.carrito, yaTiene());

  function alternar(seccionId) {
    const s = st.oferta.find((x) => x.seccionId === seccionId);
    if (!s) return;
    if (enCarrito(seccionId)) { st.carrito = st.carrito.filter((x) => x.seccionId !== seccionId); toast(`Quitaste ${s.curso}`); }
    else {
      if (st.carrito.length >= MAX_CURSOS) return toast(`Máximo ${MAX_CURSOS} cursos por solicitud`, "error");
      if (Number(s.cuposDisponibles) <= 0) return toast("Esa sección no tiene cupos", "error");
      st.carrito.push(s);
      validar(s.seccionId);
      const p = problemas().get(s.seccionId);
      toast(p ? `Agregaste ${s.curso}, pero: ${p[0]}` : `Agregaste ${s.curso} al carrito`, p ? "error" : "");
    }
    pintar();
  }

  async function validar(seccionId) {
    if (st.elegs.has(seccionId)) return;
    st.elegs.set(seccionId, null);
    const { status, datos } = await api("GET", `/movil/elegibilidad/${st.perfil.codigo}?seccionId=${encodeURIComponent(seccionId)}`);
    st.elegs.set(seccionId, status === 200 ? datos : { elegible: false, motivos: [datos.mensaje || `No se pudo validar (${status})`] });
    if (["carrito", "detalle"].includes(st.vista)) pintar();
  }

  function barraCarrito() {
    if (!vivo) return;
    const b = $("#t-barra", raiz);
    const ver = !!st.perfil && st.carrito.length > 0 && ["oferta", "detalle"].includes(st.vista);
    b.classList.toggle("oculto", !ver);
    cuerpo.classList.toggle("con-barra", ver); // que la barra no tape el último curso
    const g = $("#t-globo", raiz);
    g.classList.toggle("oculto", !st.carrito.length);
    g.textContent = st.carrito.length;
    if (!ver) return;
    const malos = problemas().size;
    b.innerHTML = `<div><strong>${st.carrito.length} curso${st.carrito.length === 1 ? "" : "s"} · ${soles(total())}</strong><small>${malos ? `⚠ ${malos} con problemas de horario` : `${creditos()} créditos · un solo pago`}</small></div><button class="btn acento chico" id="t-ver-carrito">Ver carrito →</button>`;
    $("#t-ver-carrito", b).addEventListener("click", () => ir("carrito"));
  }

  // ------------------------------------------------------------ cabecera y nav
  function cabecera() {
    if (!vivo) return;
    const cab = $("#t-cab", raiz);
    $("#t-nav", raiz).classList.toggle("oculto", !st.perfil);
    $$("#t-nav button", raiz).forEach((b) => b.classList.toggle("activa", b.dataset.ir === st.vista || (b.dataset.ir === "oferta" && st.vista === "detalle") || (b.dataset.ir === "matricula" && st.vista === "pago")));
    if (!st.perfil) { cab.innerHTML = `<div class="app-cab"><div class="saludo">Matrícula 2027-1</div><h2>¿A qué estudiante atiendes?</h2></div>`; return; }
    cab.innerHTML = `<div class="app-cab">
      <div class="saludo">Hola,</div><h2>${esc(st.perfil.nombre)}</h2>
      <div class="fila"><span class="chip">${esc(st.perfil.codigo)}</span>${propio ? `<span class="chip">🔒 Cognito</span>` : `<button class="chip enlace-chip" id="t-cambiar">Cambiar estudiante</button>`}${st.m && !TERMINALES.has(st.m.estado) ? `<span class="chip">⏳ Matrícula en curso</span>` : ""}</div>
    </div>`;
    $("#t-cambiar", cab)?.addEventListener("click", () => ir("perfiles"));
  }

  // ---------------------------------------------------------------- pantallas
  function pintar() {
    if (!vivo) return;
    cabecera();
    barraCarrito();
    if (st.vista === "perfiles") return pintarPerfiles();
    if (st.vista === "oferta") return pintarOferta();
    if (st.vista === "detalle") return pintarDetalle();
    if (st.vista === "carrito") return pintarCarrito();
    if (st.vista === "matricula") return pintarMatricula();
    if (st.vista === "pago") return pintarPago();
    if (st.vista === "miscursos") return pintarMisCursos();
  }

  function pintarPerfiles() {
    cuerpo.innerHTML = `
      <p class="meta" style="margin:2px 2px 12px">Ingresaste como Operaciones TI: puedes operar en nombre de un estudiante de prueba. Cada uno muestra una regla de elegibilidad distinta.</p>
      ${PERFILES.map((p) => `
        <button class="perfil" data-codigo="${p.codigo}">
          <span class="avatar" style="background:${p.color}">${iniciales(p.nombre)}</span>
          <span><strong>${esc(p.nombre)}</strong><small>${p.codigo} · ${esc(p.nota)}</small></span>
        </button>`).join("")}`;
    $$(".perfil", cuerpo).forEach((b) => b.addEventListener("click", () => {
      st.perfil = PERFILES.find((p) => p.codigo === b.dataset.codigo);
      st.m = null; st.traza = null; st.saga = null; st.carrito = []; st.elegs = new Map(); st.historial = [];
      pintarEscena();
      ir("oferta"); cargarOferta(); cargarHistorial();
    }));
  }

  function tarjetaCurso(s) {
    const cap = Number(s.capacidad) || 0;
    const disp = Number(s.cuposDisponibles) || 0;
    const pct = cap ? (disp / cap) * 100 : 0;
    const nivel = disp === 0 ? "cero" : disp <= Math.max(2, cap * 0.15) ? "pocos" : "";
    const dentro = enCarrito(s.seccionId);
    const choque = dentro ? problemas().get(s.seccionId) : problemasCarrito([...st.carrito, s], yaTiene()).get(s.seccionId);
    return `
      <article class="curso ${disp === 0 ? "agotado" : ""} ${dentro ? "elegido" : ""} ${st.cambiados.has(s.seccionId) ? "cambio" : ""}" data-seccion="${esc(s.seccionId)}">
        <div class="curso-cab"><h3>${esc(s.curso)}</h3><span class="chip">${esc(s.seccionId)}</span></div>
        <div class="detalle">${esc(s.docente)} · ${esc(s.horario)}<br>${esc(MODALIDAD[s.modalidad] || s.modalidad)} · ${esc(s.creditos)} créditos · ${soles(s.precio)}</div>
        ${choque ? `<div class="choque">⚠ ${esc(choque[0])}</div>` : ""}
        <div class="curso-pie">
          <div class="cupos ${nivel}">
            <div class="barra-cupo"><i style="width:${pct}%"></i></div>
            <span><strong>${disp}</strong> / ${cap} cupos</span>
          </div>
          <button class="btn chico ${dentro ? "" : "acento"}" data-agregar="${esc(s.seccionId)}" ${disp === 0 && !dentro ? "disabled" : ""}>${dentro ? "✓ En carrito" : "+ Agregar"}</button>
        </div>
      </article>`;
  }

  function pintarOferta() {
    const modalidades = ["Todas", ...new Set(st.oferta.map((s) => MODALIDAD[s.modalidad] || s.modalidad))];
    const lista = st.oferta.filter((s) =>
      (st.filtro === "Todas" || (MODALIDAD[s.modalidad] || s.modalidad) === st.filtro) &&
      (!st.texto || `${s.curso} ${s.seccionId} ${s.docente}`.toLowerCase().includes(st.texto.toLowerCase())));
    const meta = st.ofertaMeta;
    cuerpo.innerHTML = `
      <div class="buscador"><input id="t-buscar" placeholder="Buscar curso, sección o docente" value="${esc(st.texto)}"></div>
      <div class="filtros">${modalidades.map((m) => `<button class="filtro ${m === st.filtro ? "activo" : ""}" data-f="${esc(m)}">${esc(m)}</button>`).join("")}</div>
      <div class="vivo-barra">
        ${meta?.error ? `<span class="chip error">Sin conexión</span>` : meta?.modoContingencia ? `<span class="chip alerta vivo"><span class="punto"></span> Contingencia</span>` : `<span class="chip ok vivo"><span class="punto"></span> Cupos en vivo</span>`}
        <span id="t-act">${meta?.actualizadoEn ? `actualizado ${haceCuanto(meta.actualizadoEn)}` : ""}</span>
      </div>
      ${meta?.error ? `<div class="aviso error">${esc(meta.error)}</div>` : ""}
      ${meta?.modoContingencia ? `<div class="aviso alerta">${esc(meta.mensaje)}</div>` : ""}
      ${!st.oferta.length && !meta?.error ? `<div class="aviso info">La campaña aún no está abierta. Pide a Operaciones TI que la abra (rol Operaciones → <b>Abrir campaña</b>).</div>` : ""}
      ${lista.map(tarjetaCurso).join("")}`;
    const buscar = $("#t-buscar", cuerpo);
    buscar.addEventListener("input", () => { st.texto = buscar.value; const pos = buscar.selectionStart; pintarOferta(); const b = $("#t-buscar", cuerpo); b.focus(); b.setSelectionRange(pos, pos); });
    $$(".filtro", cuerpo).forEach((b) => b.addEventListener("click", () => { st.filtro = b.dataset.f; pintarOferta(); }));
    $$("[data-agregar]", cuerpo).forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); alternar(b.dataset.agregar); }));
    $$(".curso", cuerpo).forEach((c) => c.addEventListener("click", () => abrirDetalle(c.dataset.seccion)));
  }

  function abrirDetalle(seccionId) {
    st.seccion = st.oferta.find((s) => s.seccionId === seccionId);
    ir("detalle");
    validar(seccionId);
  }

  function avisoElegibilidad(e) {
    if (!e) return `<div class="aviso info">Validando tus requisitos con el Sistema Académico…</div>`;
    if (e.elegible) return `<div class="aviso ${e.provisional ? "alerta" : "ok"}">${e.provisional ? `⚠ ${esc(e.mensaje || "Elegibilidad provisional: el Sistema Académico no responde.")}` : "✓ Cumples los requisitos para esta sección."}</div>`;
    return `<div class="aviso error"><strong>No puedes matricularte en esta sección</strong><ul>${(e.motivos || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
  }

  function pintarDetalle() {
    const s = st.oferta.find((x) => x.seccionId === st.seccion?.seccionId) || st.seccion;
    if (!s) return ir("oferta");
    const e = st.elegs.get(s.seccionId);
    const disp = Number(s.cuposDisponibles) || 0;
    const dentro = enCarrito(s.seccionId);
    const choque = problemasCarrito(dentro ? st.carrito : [...st.carrito, s], yaTiene()).get(s.seccionId);
    cuerpo.innerHTML = `
      <button class="volver" id="t-volver">← Cursos</button>
      <div class="hoja">
        <span class="chip">${esc(s.seccionId)}</span>
        <h3 style="margin-top:8px">${esc(s.curso)}</h3>
        <div class="dato"><span>Docente</span><strong>${esc(s.docente)}</strong></div>
        <div class="dato"><span>Horario</span><strong>${esc(s.horario)}</strong></div>
        <div class="dato"><span>Modalidad</span><strong>${esc(MODALIDAD[s.modalidad] || s.modalidad)}</strong></div>
        <div class="dato"><span>Créditos</span><strong>${esc(s.creditos)}</strong></div>
        <div class="dato"><span>Prerrequisitos</span><strong>${s.prerrequisitos?.length ? esc(s.prerrequisitos.join(", ")) : "Ninguno"}</strong></div>
        <div class="dato"><span>Costo</span><strong>${soles(s.precio)}</strong></div>
        <div class="cupos ${disp === 0 ? "cero" : disp <= 2 ? "pocos" : ""}" style="margin-top:10px">
          <div class="barra-cupo"><i style="width:${(disp / (Number(s.capacidad) || 1)) * 100}%"></i></div>
          <span><strong>${disp}</strong> / ${esc(s.capacidad)} cupos</span>
        </div>
      </div>
      ${avisoElegibilidad(e)}
      ${choque ? `<div class="aviso alerta">⚠ ${choque.map(esc).join("<br>⚠ ")}</div>` : ""}
      <button class="btn ${dentro ? "" : "acento"} bloque" id="t-agregar" ${(!dentro && (disp === 0 || e?.elegible === false)) ? "disabled" : ""}>
        ${dentro ? "Quitar del carrito" : disp === 0 ? "Sin cupos" : `Agregar al carrito · ${soles(s.precio)}`}
      </button>
      <p class="meta" style="text-align:center">Puedes llevar hasta ${MAX_CURSOS} cursos y pagarlos con una sola boleta.</p>`;
    $("#t-volver", cuerpo).addEventListener("click", () => ir("oferta"));
    $("#t-agregar", cuerpo).addEventListener("click", () => alternar(s.seccionId));
  }

  function pintarCarrito() {
    const enCurso = st.m && !TERMINALES.has(st.m.estado);
    const probs = problemas();
    const noElegibles = st.carrito.filter((s) => st.elegs.get(s.seccionId)?.elegible === false);
    const validando = st.carrito.some((s) => !st.elegs.get(s.seccionId));
    st.carrito.forEach((s) => validar(s.seccionId));
    const bloqueos = [
      ...(probs.size ? ["Resuelve los cruces de horario o cursos repetidos"] : []),
      ...(noElegibles.length ? ["Quita los cursos que no cumplen requisitos"] : []),
      ...(enCurso ? ["Ya tienes una matrícula en curso: págala o espera que termine"] : []),
    ];
    cuerpo.innerHTML = `
      <h3 class="sub">Mi carrito <small>${st.carrito.length}/${MAX_CURSOS} cursos</small></h3>
      ${!st.carrito.length ? `<div class="aviso info">Tu carrito está vacío. En <b>Cursos</b>, toca <b>+ Agregar</b> en los cursos que quieras llevar.</div>` : ""}
      ${st.carrito.map((s) => {
        const p = probs.get(s.seccionId);
        const e = st.elegs.get(s.seccionId);
        return `<div class="item-carrito ${p || e?.elegible === false ? "con-problema" : ""}">
          <div><strong>${esc(s.curso)}</strong><small>${esc(s.seccionId)} · ${esc(s.horario)}</small>
            ${p ? `<span class="choque">⚠ ${esc(p.join(" · "))}</span>` : ""}
            ${e?.elegible === false ? `<span class="choque">✕ ${esc((e.motivos || []).join(" · "))}</span>` : e?.provisional ? `<span class="meta">Requisitos provisionales</span>` : !e ? `<span class="meta">Validando requisitos…</span>` : ""}
          </div>
          <div class="item-der"><b>${soles(s.precio)}</b><button class="enlace" data-quitar="${esc(s.seccionId)}">Quitar</button></div>
        </div>`;
      }).join("")}
      ${st.carrito.length ? `<div class="hoja total-carrito"><div class="dato"><span>Créditos</span><strong>${creditos()}</strong></div><div class="dato"><span>Total a pagar (una boleta)</span><strong>${soles(total())}</strong></div></div>` : ""}
      <h3 class="sub">Horario de la semana</h3>
      <div class="hoja">${grillaSemanal([...yaTiene().map((s) => ({ ...s, tipo: "matriculado" })), ...st.carrito.map((s) => ({ ...s, tipo: "carrito" }))])}</div>
      ${bloqueos.length && st.carrito.length ? `<div class="aviso alerta">${bloqueos.map(esc).join("<br>")}</div>` : ""}
      <button class="btn acento bloque" id="t-reservar" ${!st.carrito.length || bloqueos.length || validando || st.enviando ? "disabled" : ""}>
        ${st.enviando ? "Reservando…" : validando && st.carrito.length ? "Validando requisitos…" : `Reservar ${st.carrito.length || ""} curso${st.carrito.length === 1 ? "" : "s"} · ${soles(total())}`}
      </button>
      <p class="meta" style="text-align:center">Tus cupos quedan separados mientras pagas. Si un curso se queda sin cupo justo antes, se reserva el resto y la boleta se recalcula.</p>`;
    $$("[data-quitar]", cuerpo).forEach((b) => b.addEventListener("click", () => alternar(b.dataset.quitar)));
    $("#t-reservar", cuerpo).addEventListener("click", reservar);
  }

  async function reservar() {
    if (st.enviando || !st.carrito.length) return;
    st.enviando = true; pintarCarrito();
    const ids = st.carrito.map((s) => s.seccionId).sort();
    // Idempotency-Key estable por estudiante+carrito: un reintento o doble clic no crea otra matrícula.
    const k = `${st.perfil.codigo}#${ids.join(",")}`;
    if (!st.claves.has(k)) st.claves.set(k, nuevaClave());
    const { status, datos } = await api("POST", "/movil/matriculas", { codigoEstudiante: st.perfil.codigo, secciones: ids }, { "idempotency-key": st.claves.get(k) });
    st.enviando = false;
    if (status !== 202) {
      const extra = datos.cruces?.length ? `: ${datos.cruces.map((c) => c.detalle).join("; ")}` : datos.motivos?.length ? `: ${datos.motivos.join("; ")}` : "";
      toast(`${datos.mensaje || `No se pudo reservar (${status})`}${extra}`, "error");
      pintarCarrito();
      return;
    }
    st.claves.delete(k);
    const cursos = st.carrito.filter((s) => (datos.secciones || ids).includes(s.seccionId));
    st.m = {
      correlationId: datos.correlationId, cursos, excluidas: datos.excluidas || [], rechazadas: [], matriculas: [],
      estado: "SOLICITADA", inicio: Date.now(), linea: [], provisional: datos.elegibilidad?.provisional,
    };
    st.carrito = [];
    st.pago = null; st.traza = null; st.saga = null;
    toast(datos.duplicado ? "Ya estabas en proceso: se reutilizó tu solicitud"
      : datos.excluidas?.length ? `Reservando ${cursos.length} curso(s); ${datos.excluidas.length} no se pudo(ieron) incluir` : `Solicitud recibida: separando ${cursos.length} cupo(s)…`,
    datos.excluidas?.length ? "error" : "");
    ir("matricula");
    seguir();
  }

  // ------------------------------------------------------------- mi matrícula
  function listaCursos(m) {
    const reservados = m.reservadas;
    const matriculada = new Map((m.matriculas || []).map((x) => [x.seccionId, x.matriculaId]));
    const rechazada = new Map([...(m.rechazadas || []), ...(m.excluidas || [])].map((x) => [x.seccionId, x.motivo || (x.motivos || []).join("; ")]));
    const filas = m.cursos.map((c) => {
      const est = matriculada.has(c.seccionId) ? ["ok", "Matriculado"] : rechazada.has(c.seccionId) ? ["error", "No incluido"]
        : TERMINALES.has(m.estado) ? ["", "Liberado"]
        : reservados && !reservados.includes(c.seccionId) && m.estado !== "SOLICITADA" ? ["error", "Sin cupo"] : reservados ? ["info", "Reservado"] : ["", "Pendiente"];
      return `<div class="dato"><span>${esc(c.curso)}<br><small class="mono">${esc(c.seccionId)}</small>${rechazada.has(c.seccionId) ? `<br><small class="txt-error">${esc(rechazada.get(c.seccionId))}</small>` : ""}</span><strong><span class="chip ${est[0]}">${est[1]}</span></strong></div>`;
    });
    const extra = (m.excluidas || []).filter((x) => !m.cursos.some((c) => c.seccionId === x.seccionId))
      .map((x) => `<div class="dato"><span>${esc(x.curso || x.seccionId)}<br><small class="txt-error">${esc((x.motivos || []).join("; "))}</small></span><strong><span class="chip error">No incluido</span></strong></div>`);
    return [...filas, ...extra].join("");
  }

  function pintarMatricula() {
    const m = st.m;
    if (!m) { cuerpo.innerHTML = `<p class="vacio">No tienes una matrícula en curso.</p>`; return; }
    const vistos = new Set(m.linea.map((e) => e.tipo));
    const fallo = FALLAS[m.estado === "LIBERADA" && vistos.has("PagoRechazado") ? "PAGO_RECHAZADO" : m.estado];
    const actual = PASOS.findIndex(([t]) => !vistos.has(t));
    const puedePagar = m.boletaId && ["BOLETA_GENERADA", "RESERVADA", "SOLICITADA"].includes(m.estado) && !vistos.has("PagoConfirmado");
    const seg = Math.round((Date.now() - m.inicio) / 1000);
    cuerpo.innerHTML = `
      ${puedePagar && m.venceEn ? `<div class="reloj" id="t-reloj"><span>Tus cupos están reservados por</span><strong id="t-cuenta">--:--</strong></div>` : ""}
      ${["COMPLETADA", "MATRICULADA"].includes(m.estado) ? constancia(m) : ""}
      ${fallo ? `<div class="hoja exito"><div class="sello mal">${fallo[0]}</div><h3>${fallo[1]}</h3><p class="meta">${fallo[2]}</p><button class="btn bloque" id="t-otra">Ver otros cursos</button></div>` : ""}
      <div class="hoja">
        <div class="fila" style="justify-content:space-between"><h3>${m.cursos.length} curso${m.cursos.length === 1 ? "" : "s"} · una boleta</h3>${m.monto ? `<strong>${soles(m.monto)}</strong>` : ""}</div>
        ${listaCursos(m)}
        ${m.montoDevueltoParcial ? `<div class="aviso alerta">Matrícula parcial: se te devolvió ${soles(m.montoDevueltoParcial)} por los cursos que el Sistema Académico no registró.</div>` : ""}
      </div>
      <div class="hoja">
        <p class="meta" style="margin:0 0 10px">Tiempo transcurrido ${duracion(seg)} · meta < 12 min</p>
        <ol class="pasos">${PASOS.map(([tipo, texto, sub], i) => {
          const hecho = vistos.has(tipo);
          const cls = hecho ? "hecho" : fallo && i === actual ? "fallo" : !fallo && i === actual ? "actual" : "";
          const ev = m.linea.find((e) => e.tipo === tipo);
          return `<li class="${cls}"><span class="marca">${hecho ? "✓" : cls === "fallo" ? "✕" : i + 1}</span><span><strong>${texto}</strong><small>${ev ? hora(ev.time) : sub}</small></span></li>`;
        }).join("")}</ol>
      </div>
      ${puedePagar ? `<button class="btn acento bloque" id="t-ir-pagar">Pagar ${soles(m.monto)}</button>` : ""}
      ${!m.boletaId && !fallo && m.estado !== "COMPLETADA" ? `<p class="meta" style="text-align:center">Generando tu boleta de pago…</p>` : ""}
      ${m.provisional ? `<div class="aviso alerta">Tus requisitos son provisionales: el Sistema Académico los confirmará al registrar la matrícula.</div>` : ""}
      <p class="meta" style="text-align:center">ID de seguimiento <code>${esc(m.correlationId)}</code></p>`;
    $("#t-ir-pagar", cuerpo)?.addEventListener("click", () => { st.pago = null; ir("pago"); });
    $("#t-otra", cuerpo)?.addEventListener("click", () => { ir("oferta"); cargarOferta(); });
    $("#t-aula", cuerpo)?.addEventListener("click", () => toast("Aula virtual del LMS (simulada): ya figuras en la lista de cada docente."));
    $("#t-horario", cuerpo)?.addEventListener("click", () => { cargarHistorial(); ir("miscursos"); });
    contar();
  }

  function constancia(m) {
    const cursos = (m.matriculas || []).map((x) => ({ ...x, ...(m.cursos.find((c) => c.seccionId === x.seccionId) || {}) }));
    const listo = m.estado === "COMPLETADA";
    return `<div class="hoja exito">
      <div class="sello">✓</div><h3>¡Matrícula confirmada!</h3>
      <p class="meta">${listo ? "Ya estás inscrito y tienes acceso al aula virtual." : "Registrada en el Sistema Académico; activando tu acceso al aula virtual…"}</p>
      <div style="text-align:left;margin-top:10px">
        ${cursos.map((c) => `<div class="dato"><span>${esc(c.curso || c.seccionId)}<br><small>${esc(c.horario || "")}</small></span><strong class="mono">${esc(c.matriculaId || "—")}</strong></div>`).join("")}
        <div class="dato"><span>Pagado</span><strong>${soles(m.monto)}${m.pago?.medioPago?.ultimos4 ? ` · ${esc(m.pago.medioPago.marca || "")} •••• ${esc(m.pago.medioPago.ultimos4)}` : ""}</strong></div>
        <div class="dato"><span>Tiempo total</span><strong>${duracion((Date.now() - m.inicio) / 1000)}</strong></div>
      </div>
      <div class="dos" style="margin-top:12px"><button class="btn primario" id="t-aula">Aula virtual</button><button class="btn" id="t-horario">Mi horario</button></div>
    </div>`;
  }

  function contar() {
    const el = $("#t-cuenta", cuerpo);
    if (!el || !st.m?.venceEn) return;
    const s = Math.max(0, Math.round((Date.parse(st.m.venceEn) - Date.now()) / 1000));
    el.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    $("#t-reloj", cuerpo)?.classList.toggle("urgente", s <= 60);
  }

  // ------------------------------------------------------------ mi horario
  function pintarMisCursos() {
    const tiene = yaTiene();
    const nombre = (id) => st.oferta.find((o) => o.seccionId === id)?.curso || id;
    cuerpo.innerHTML = `
      <h3 class="sub">Mi horario 2027-1</h3>
      <div class="hoja">${tiene.length ? grillaSemanal(tiene.map((s) => ({ ...s, tipo: "matriculado" }))) : `<p class="meta" style="text-align:center">Aún no tienes cursos matriculados en esta campaña.</p>`}</div>
      <h3 class="sub">Mis solicitudes</h3>
      ${st.historial.length ? st.historial.map((h) => `
        <div class="item-carrito">
          <div><strong>${(h.seccionesMatriculadas || h.seccionesReservadas || h.secciones || [h.seccionId]).map((id) => esc(nombre(id))).join(" + ")}</strong>
            <small>${hora(h.actualizadoEn)} · <span class="mono">${esc(String(h.correlationId).slice(0, 8))}</span></small></div>
          <div class="item-der"><span class="chip ${["COMPLETADA", "MATRICULADA"].includes(h.estado) ? "ok" : TERMINALES.has(h.estado) ? "error" : "info"}">${esc(h.estado || "SOLICITADA")}</span>${h.monto ? `<b>${soles(h.monto)}</b>` : ""}</div>
        </div>`).join("") : `<p class="meta">Sin solicitudes todavía.</p>`}`;
  }

  // ------------------------------------------------------------------ pasarela
  function pintarPago() {
    const m = st.m;
    if (!m?.boletaId) return ir("matricula");
    if (st.pago?.resultado) return pintarResultadoPago();
    cuerpo.innerHTML = `
      <button class="volver" id="t-volver">← Mi matrícula</button>
      <div class="reloj" id="t-reloj"><span>Paga antes de que venza tu reserva</span><strong id="t-cuenta">--:--</strong></div>
      <div class="pasarela" style="position:relative">
        <div class="pasarela-cab"><strong>NexoPay</strong><span>${chipNube("Azure")} Pasarela segura</span></div>
        <div class="pasarela-cuerpo">
          <div class="meta">Boleta <span class="mono">${esc(m.boletaId)}</span></div>
          <div class="monto">${soles(m.monto)}</div>
          <div class="medios">
            <button class="medio ${st.medio === "TARJETA" ? "activo" : ""}" data-medio="TARJETA">💳 Tarjeta</button>
            <button class="medio ${st.medio === "YAPE" ? "activo" : ""}" data-medio="YAPE">📱 Yape</button>
          </div>
          <div id="t-form"></div>
        </div>
        <div class="procesando oculto" id="t-proc"><div><div class="giro"></div><strong id="t-proc-txt">Conectando con tu banco…</strong><p class="meta">No cierres esta pantalla</p></div></div>
      </div>
      <div class="seguro">🔒 Solo se guardan la marca y los últimos 4 dígitos</div>`;
    $("#t-volver", cuerpo).addEventListener("click", () => ir("matricula"));
    $$(".medio", cuerpo).forEach((b) => b.addEventListener("click", () => { st.medio = b.dataset.medio; pintarPago(); }));
    st.medio === "TARJETA" ? formTarjeta() : formYape();
    contar();
  }

  function formTarjeta() {
    const f = $("#t-form", cuerpo);
    f.innerHTML = `
      <div class="tarjeta-visual"><span class="marca-tj" id="tv-marca">Tarjeta</span><span class="num" id="tv-num">•••• •••• •••• ••••</span><div class="pie"><span id="tv-nom">NOMBRE DEL TITULAR</span><span id="tv-exp">MM/AA</span></div></div>
      <label class="campo">Número de tarjeta<input id="c-num" inputmode="numeric" autocomplete="off" placeholder="4111 1111 1111 1111" maxlength="19"></label>
      <label class="campo">Nombre del titular<input id="c-nom" autocomplete="off" placeholder="Como figura en la tarjeta"></label>
      <div class="dos">
        <label class="campo">Vencimiento<input id="c-exp" inputmode="numeric" placeholder="MM/AA" maxlength="5"></label>
        <label class="campo">CVV<input id="c-cvv" inputmode="numeric" placeholder="123" maxlength="4" type="password"></label>
      </div>
      <button class="btn acento bloque" id="c-pagar">Pagar ${soles(st.m.monto)}</button>
      <div class="pruebas-tj"><strong>Tarjetas de prueba:</strong><br>
        <button data-tj="4111111111111111">4111 1111 1111 1111</button> aprobada ·
        <button data-tj="4000000000000002">4000 0000 0000 0002</button> fondos insuficientes ·
        <button data-tj="4000002760003184">4000 0027 6000 3184</button> pide 3-D Secure (código 123456)<br>
        <button class="enlace" id="c-doble" style="font-family:inherit">Demostrar doble clic en Pagar</button> (idempotencia: un solo cobro)
      </div>`;
    const num = $("#c-num", f), nom = $("#c-nom", f), exp = $("#c-exp", f), cvv = $("#c-cvv", f);
    const sinc = () => {
      const d = num.value.replace(/\D/g, "");
      num.value = d.replace(/(.{4})/g, "$1 ").trim();
      $("#tv-num", f).textContent = (d + "•".repeat(Math.max(0, 16 - d.length))).replace(/(.{4})/g, "$1 ").trim();
      $("#tv-marca", f).textContent = marcaDe(d);
      $("#tv-nom", f).textContent = nom.value.toUpperCase() || "NOMBRE DEL TITULAR";
      let e = exp.value.replace(/\D/g, "").slice(0, 4);
      if (e.length > 2) e = `${e.slice(0, 2)}/${e.slice(2)}`;
      exp.value = e;
      $("#tv-exp", f).textContent = e || "MM/AA";
    };
    [num, nom, exp].forEach((i) => i.addEventListener("input", sinc));
    $$("[data-tj]", f).forEach((b) => b.addEventListener("click", () => {
      num.value = b.dataset.tj; nom.value = st.perfil.nombre; exp.value = "1229"; cvv.value = "123"; sinc();
    }));
    const validar = () => {
      const d = num.value.replace(/\D/g, "");
      const [mm, aa] = exp.value.split("/").map(Number);
      const vence = mm >= 1 && mm <= 12 && aa && new Date(2000 + aa, mm) > new Date();
      const errores = [[num, luhn(d)], [nom, nom.value.trim().length >= 3], [exp, vence], [cvv, /^\d{3,4}$/.test(cvv.value)]];
      errores.forEach(([el, ok]) => el.parentElement.classList.toggle("invalido", !ok));
      return errores.every(([, ok]) => ok) ? d : null;
    };
    $("#c-pagar", f).addEventListener("click", async () => {
      const d = validar();
      if (!d) return toast("Revisa los datos de la tarjeta", "error");
      const regla = TARJETAS[d] || { resultado: "APROBADO", marca: marcaDe(d) };
      if (regla.resultado === "3DS") {
        const otp = await pedir3ds();
        if (otp === null) return;
        const ok = otp === "123456";
        return cobrar({ resultado: ok ? "APROBADO" : "RECHAZADO", motivo: ok ? undefined : "Autenticación 3-D Secure fallida", medio: { tipo: "TARJETA", marca: regla.marca, ultimos4: d.slice(-4) } });
      }
      cobrar({ resultado: regla.resultado, motivo: regla.motivo, medio: { tipo: "TARJETA", marca: regla.marca, ultimos4: d.slice(-4) } });
    });
    $("#c-doble", f).addEventListener("click", () => {
      num.value = "4111111111111111"; nom.value = st.perfil.nombre; exp.value = "1229"; cvv.value = "123"; sinc();
      cobrar({ resultado: "APROBADO", medio: { tipo: "TARJETA", marca: "Visa", ultimos4: "1111" } }, 2);
    });
  }

  function formYape() {
    const f = $("#t-form", cuerpo);
    f.innerHTML = `
      <div class="aviso info">Abre Yape, ve a <b>Código de aprobación</b> e ingrésalo aquí. (Simulado: cualquier código de 6 dígitos se aprueba; <span class="mono">000000</span> se rechaza).</div>
      <label class="campo">Celular<input id="y-cel" inputmode="numeric" placeholder="987 654 321" maxlength="11"></label>
      <label class="campo">Código de aprobación<input id="y-cod" inputmode="numeric" placeholder="6 dígitos" maxlength="6"></label>
      <button class="btn acento bloque" id="y-pagar">Pagar ${soles(st.m.monto)} con Yape</button>`;
    $("#y-pagar", f).addEventListener("click", () => {
      const cel = $("#y-cel", f).value.replace(/\D/g, "");
      const cod = $("#y-cod", f).value.replace(/\D/g, "");
      $("#y-cel", f).parentElement.classList.toggle("invalido", !/^9\d{8}$/.test(cel));
      $("#y-cod", f).parentElement.classList.toggle("invalido", cod.length !== 6);
      if (!/^9\d{8}$/.test(cel) || cod.length !== 6) return toast("Celular de 9 dígitos y código de 6 dígitos", "error");
      cobrar({ resultado: cod === "000000" ? "RECHAZADO" : "APROBADO", motivo: cod === "000000" ? "Código de aprobación inválido" : undefined, medio: { tipo: "YAPE", ultimos4: cel.slice(-4) } });
    });
  }

  function pedir3ds() {
    return new Promise((resolver) => {
      const f = $("#t-form", cuerpo);
      const previo = f.innerHTML;
      f.innerHTML = `
        <div class="aviso info"><strong>Verificación de tu banco (3-D Secure)</strong><br>Enviamos un código a tu celular registrado. (Simulado: usa <span class="mono">123456</span>).</div>
        <label class="campo">Código de verificación<input id="o-cod" inputmode="numeric" maxlength="6" placeholder="6 dígitos"></label>
        <button class="btn acento bloque" id="o-ok">Verificar y pagar</button>
        <button class="btn bloque" id="o-no" style="margin-top:8px">Cancelar</button>`;
      $("#o-cod", f).focus();
      $("#o-ok", f).addEventListener("click", () => resolver($("#o-cod", f).value.trim()));
      $("#o-no", f).addEventListener("click", () => { f.innerHTML = previo; formTarjeta(); resolver(null); });
    });
  }

  async function cobrar(cuerpoPago, veces = 1) {
    const proc = $("#t-proc", cuerpo);
    proc.classList.remove("oculto");
    $$("button", $("#t-form", cuerpo)).forEach((b) => { b.disabled = true; });
    const textos = ["Conectando con tu banco…", "Autorizando el cargo…", "Confirmando con Pagos Digitales…"];
    let i = 0;
    const rot = setInterval(() => { const t = $("#t-proc-txt", cuerpo); if (t) t.textContent = textos[++i % textos.length]; }, 700);
    await new Promise((r) => setTimeout(r, 1400));
    const respuestas = await Promise.all(Array.from({ length: veces }, () => pagarBoleta(st.m.boletaId, cuerpoPago)));
    clearInterval(rot);
    const principal = respuestas.find((r) => r.status === 201) || respuestas[0];
    const d = principal.datos;
    const aprobado = principal.status === 201 || d.cobroDuplicadoEvitado || d.estado === "PAGADA";
    st.pago = {
      resultado: aprobado ? "APROBADO" : principal.status === 0 || principal.status >= 400 && principal.status !== 409 ? "ERROR" : "RECHAZADO",
      datos: d, respuestas, medio: cuerpoPago.medio, motivo: d.motivo || cuerpoPago.motivo || d.mensaje,
    };
    if (aprobado) st.m.pago = { ...d, medioPago: d.medioPago || cuerpoPago.medio };
    pintarResultadoPago();
  }

  function pintarResultadoPago() {
    const p = st.pago;
    const dobles = p.respuestas?.length > 1;
    const evitados = p.respuestas?.filter((r) => r.datos.cobroDuplicadoEvitado).length || 0;
    cuerpo.innerHTML = p.resultado === "APROBADO" ? `
      <div class="hoja exito">
        <div class="sello">✓</div><h3>Pago aprobado</h3>
        <p class="meta">Tu banco autorizó el cargo. Estamos registrando tu matrícula.</p>
        <div style="text-align:left;margin-top:10px">
          <div class="dato"><span>Monto</span><strong>${soles(st.m.monto)}</strong></div>
          <div class="dato"><span>Medio</span><strong>${p.medio.tipo === "YAPE" ? "Yape" : esc(p.medio.marca)} •••• ${esc(p.medio.ultimos4)}</strong></div>
          <div class="dato"><span>Autorización</span><strong class="mono">${esc(p.datos.autorizacion || p.datos.pagoId || "—")}</strong></div>
          <div class="dato"><span>ID de pago</span><strong class="mono">${esc(p.datos.pagoId || "—")}</strong></div>
        </div>
        ${dobles ? `<div class="aviso ok">Se enviaron ${p.respuestas.length} solicitudes de pago a la vez: solo hubo <b>un cobro</b> (${evitados} duplicado${evitados === 1 ? "" : "s"} evitado${evitados === 1 ? "" : "s"} por la pasarela).</div>` : ""}
        <button class="btn primario bloque" id="t-seguir" style="margin-top:12px">Ver el estado de mi matrícula</button>
      </div>` : `
      <div class="hoja exito">
        <div class="sello mal">✕</div><h3>${p.resultado === "ERROR" ? "No se pudo procesar" : "Pago rechazado"}</h3>
        <p class="meta">${esc(p.motivo || "El banco no autorizó el cargo.")}</p>
        <div class="aviso alerta">La SAGA libera tu cupo automáticamente (compensación). Puedes volver a reservar si aún hay cupos.</div>
        <button class="btn primario bloque" id="t-seguir" style="margin-top:12px">Ver el estado de mi matrícula</button>
      </div>`;
    $("#t-seguir", cuerpo).addEventListener("click", () => ir("matricula"));
  }

  // ------------------------------------------------------------ datos en vivo
  async function cargarOferta() {
    const t0 = performance.now();
    const { status, datos } = await api("GET", "/movil/oferta");
    st.ultimaLecturaMs = Math.round(performance.now() - t0);
    if (status !== 200) {
      st.ofertaMeta = { error: datos.mensaje ? `${datos.mensaje}${datos.detalle ? ` (${datos.detalle})` : ""}` : `No se pudo leer la oferta (HTTP ${status})` };
    } else {
      st.cambiados = new Set();
      for (const s of datos.secciones) {
        const prev = st.previos.get(s.seccionId);
        if (prev != null && prev !== s.cuposDisponibles) st.cambiados.add(s.seccionId);
        st.previos.set(s.seccionId, s.cuposDisponibles);
      }
      st.oferta = datos.secciones;
      // El carrito guarda la versión más reciente de cada sección (cupos y precio).
      st.carrito = st.carrito.map((c) => datos.secciones.find((s) => s.seccionId === c.seccionId) || c);
      st.ofertaMeta = datos;
      if (st.cambiados.size) setTimeout(() => { st.cambiados.clear(); $$(".curso.cambio", cuerpo).forEach((c) => c.classList.remove("cambio")); }, 1800);
    }
    const c = $("#e-cqrs", raiz);
    if (c) c.innerHTML = status === 200
      ? `Fuente <code>${esc(datos.fuente)}</code> (modelo de lectura) · ${datos.secciones.length} secciones · respuesta en <b>${st.ultimaLecturaMs} ms</b> · Sistema Académico ${datos.sistemaAcademico?.circuito === "CERRADO" ? `<span class="chip ok">circuito cerrado</span>` : `<span class="chip alerta">circuito ${esc(datos.sistemaAcademico?.circuito || "?")}</span>`}`
      : `<span class="chip error">HTTP ${status}</span> ${esc(datos.mensaje || "")}`;
    if (st.vista === "oferta") pintarOferta();
    else if (st.vista === "detalle") pintarDetalle();
    barraCarrito();
  }

  /** Historial del estudiante (sus solicitudes): alimenta "Mi horario" y la detección de cruces. */
  async function cargarHistorial() {
    if (!st.perfil) return;
    const { status, datos } = await api("GET", `/mesa/estudiantes/${encodeURIComponent(st.perfil.codigo)}`);
    if (status === 200) st.historial = datos.matriculas || [];
    if (["miscursos", "carrito", "oferta"].includes(st.vista)) pintar();
  }

  async function seguir() {
    const m = st.m;
    if (!m) return;
    const { status, datos } = await api("GET", `/movil/matriculas/${m.correlationId}`);
    if (status === 200 && st.m === m) {
      const antes = m.estado;
      Object.assign(m, {
        estado: datos.estado || m.estado, boletaId: datos.boletaId || m.boletaId, monto: datos.monto ?? m.monto,
        venceEn: datos.venceEn || m.venceEn, matriculaId: datos.matriculaId || m.matriculaId, linea: datos.lineaDeTiempo || m.linea,
        reservadas: datos.seccionesReservadas || m.reservadas, rechazadas: datos.rechazadas?.length ? datos.rechazadas : m.rechazadas,
        excluidas: datos.excluidas?.length ? datos.excluidas : m.excluidas, matriculas: datos.matriculas?.length ? datos.matriculas : m.matriculas,
        montoDevueltoParcial: datos.montoDevueltoParcial ?? m.montoDevueltoParcial,
      });
      if (["matricula"].includes(st.vista)) pintarMatricula();
      if (antes !== m.estado) { cabecera(); if (TERMINALES.has(m.estado) || m.estado === "MATRICULADA") cargarHistorial(); }
    }
    await escena();
  }

  async function escena() {
    const m = st.m;
    if (!m) return;
    const [t, s] = await Promise.all([api("GET", `/mesa/trazabilidad/${m.correlationId}`), api("GET", `/mesa/saga/${m.correlationId}`)]);
    if (st.m !== m) return;
    if (t.status === 200) st.traza = t.datos;
    if (s.status === 200) st.saga = s.datos;
    else if (s.status !== 404 && !st.saga) st.saga = { error: s.datos.mensaje || `HTTP ${s.status}` };
    pintarEscena();
  }

  function pintarEscena() {
    if (!vivo) return;
    const sagaEl = $("#e-saga", raiz);
    sagaEl.innerHTML = st.saga?.error ? `<div class="aviso alerta">No se pudo leer la SAGA: ${esc(st.saga.error)}</div>` : dibujarSaga(st.saga);
    const ev = st.traza?.eventos || [];
    $("#e-corr", raiz).innerHTML = st.m ? `<span class="mono">${esc(st.m.correlationId.slice(0, 13))}…</span>` : "";
    const firma = `${st.m?.correlationId}:${ev.length}`;
    if (st.firmaFeed === firma && ev.length) { /* sin eventos nuevos: no se repinta (evita parpadeo) */ }
    else $("#e-feed", raiz).innerHTML = ev.length
      ? [...ev].reverse().map((e) => {
        const d = e.data || {};
        const cursos = d.secciones?.length > 1 ? ` · ${d.secciones.length} cursos` : d.matriculas?.length > 1 ? ` · ${d.matriculas.length} cursos` : "";
        return `<li><time>${hora(e.time)}</time>${chipNube(e.nube || NUBE_EVENTO[e.tipo] || "AWS")}<span><strong>${esc(e.tipo)}</strong>${cursos}${d.boletaId ? ` · ${esc(d.boletaId)}` : ""}${d.monto ? ` · ${soles(d.monto)}` : ""}${d.pagoId ? ` · ${esc(d.pagoId)}` : ""}${d.motivo ? ` · ${esc(d.motivo)}` : ""}${d.parcial ? " · parcial" : ""}</span></li>`;
      }).join("")
      : `<li class="vacio" style="display:block">${st.m ? "Esperando los primeros eventos…" : "Arma tu carrito y reserva para ver los eventos."}</li>`;
    st.firmaFeed = firma;
    const ultimo = ev.at(-1);
    const que = $("#e-que", raiz);
    que.classList.toggle("oculto", !ultimo || !EXPLICA[ultimo.tipo]);
    if (ultimo && EXPLICA[ultimo.tipo]) que.innerHTML = `<strong>${esc(ultimo.tipo)}:</strong> ${esc(EXPLICA[ultimo.tipo])}`;
  }

  // ------------------------------------------------------------------ ciclos
  cada(() => { if (st.perfil && ["oferta", "detalle", "carrito"].includes(st.vista)) cargarOferta(); }, 3000);
  cada(() => { if (st.m && (!TERMINALES.has(st.m.estado) || !st.m.cerrado)) { if (TERMINALES.has(st.m.estado)) st.m.cerrado = true; seguir(); } }, 2000);
  cada(() => {
    contar();
    const act = $("#t-act", cuerpo);
    if (act && st.ofertaMeta?.actualizadoEn) act.textContent = `actualizado ${haceCuanto(st.ofertaMeta.actualizadoEn)}`;
  }, 1000);

  pintar();
  pintarEscena();
  if (st.perfil) { cargarOferta(); cargarHistorial(); }
  return () => { vivo = false; timers.forEach(clearInterval); };
}
