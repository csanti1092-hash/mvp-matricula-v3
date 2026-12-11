// Modo demostración: simula en el navegador las APIs de Canal (AWS), la pasarela (Azure) y el login (Cognito).
// Sirve para ensayar la exposición sin nube o como respaldo si el laboratorio no está disponible.
// Reproduce los mismos estados, eventos y compensaciones que el backend real (v4: varios cursos, una boleta).

const SECCIONES = [
  ["ISW-301-A", "ISW-301", "Arquitectura de Software", "Dra. Rosa Quispe", "Lun y Mié 19:00-22:00", "H", 40, 4, 210, ["ISW-201"]],
  ["ISW-301-B", "ISW-301", "Arquitectura de Software", "Mg. Luis Paredes", "Sáb 08:00-13:00", "V", 2, 4, 210, ["ISW-201"]],
  ["BDD-201-A", "BDD-201", "Bases de Datos", "Ing. Carla Mendoza", "Mar y Jue 19:00-22:00", "P", 35, 4, 210, []],
  ["RED-210-N", "RED-210", "Redes y Comunicaciones", "Ing. Jorge Salas", "Vie 19:00-22:00", "V", 50, 3, 210, ["ISW-101"]],
  ["ADM-110-H", "ADM-110", "Gestión de Proyectos", "Mg. Patricia León", "Mié 07:00-10:00", "H", 30, 3, 190, []],
  ["MAT-150-A", "MAT-150", "Estadística Aplicada", "Dr. Andrés Vega", "Sáb 14:00-18:00", "P", 1, 3, 190, []],
  ["CLD-320-A", "CLD-320", "Computación en la Nube", "Mg. Sofía Ramírez", "Jue 20:00-23:00", "V", 25, 4, 210, []],
  ["ETI-100-V", "ETI-100", "Ética y Ciudadanía Digital", "Lic. Mario Chávez", "Vie 08:00-10:00", "V", 60, 2, 190, []],
];
// Usuarios de Cognito simulados (la contraseña de todos es Demo2027).
const CLAVE_DEMO = "Demo2027";
const USUARIOS = {
  20231001: ["Ana Torres", "estudiantes"], 20231002: ["Bruno Díaz", "estudiantes"], 20231003: ["Carmen Ríos", "estudiantes"],
  20231004: ["Diego Huamán", "estudiantes"], operador: ["Operaciones TI", "operaciones"], mesa: ["Mesa de Ayuda", "mesa-ayuda"],
};
export function loginDemo(usuario, clave) {
  const u = USUARIOS[String(usuario).trim().toLowerCase()];
  if (!u || clave !== CLAVE_DEMO) return { error: "Usuario o contraseña incorrectos" };
  return { sesion: { usuario: String(usuario).trim().toLowerCase(), nombre: u[0], grupos: [u[1]], token: `demo.${Date.now()}`, vence: Date.now() + 3600000 } };
}

// Cruces de horario (misma regla que el backend).
const DIA = { lun: 1, mar: 2, mie: 3, jue: 4, vie: 5, sab: 6, dom: 7 };
function tramos(h) {
  const t = String(h).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = t.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return [];
  return [...t.slice(0, m.index).matchAll(/\b(lun|mar|mie|jue|vie|sab|dom)/g)].map((x) => ({ dia: DIA[x[1]], ini: m[1] * 60 + +m[2], fin: m[3] * 60 + +m[4] }));
}
const cruzan = (a, b) => tramos(a).some((p) => tramos(b).some((q) => p.dia === q.dia && p.ini < q.fin && q.ini < p.fin));
const ALUMNOS = {
  20231001: { nombre: "Ana Torres", activo: true, deuda: false, aprobados: ["ISW-101", "ISW-201", "MAT-101"] },
  20231002: { nombre: "Bruno Díaz", activo: true, deuda: true, aprobados: ["ISW-101", "ISW-201"] },
  20231003: { nombre: "Carmen Ríos", activo: true, deuda: false, aprobados: ["ISW-101"] },
  20231004: { nombre: "Diego Huamán", activo: false, deuda: false, aprobados: ["ISW-101"] },
};
const RANGO = {
  MatriculaSolicitada: ["SOLICITADA", 1], ReservaCreada: ["RESERVADA", 2], BoletaGenerada: ["BOLETA_GENERADA", 3],
  PagoRechazado: ["PAGO_RECHAZADO", 4], PagoConfirmado: ["PAGADA", 4], MatriculaConfirmada: ["MATRICULADA", 5],
  AltaLmsRealizada: ["COMPLETADA", 6], ReservaRechazada: ["RECHAZADA", 7], ReservaLiberada: [null, 7], DevolucionRealizada: ["DEVUELTA", 8],
};
const AZURE = new Set(["BoletaGenerada", "PagoConfirmado", "PagoRechazado", "DevolucionRealizada"]);
const MIN_RESERVA = 3;

const st = {
  abierta: false,
  cupos: new Map(),
  actualizado: new Map(),
  mocks: { saCaido: false, saLatenciaMs: 4000, saRechazarMatricula: false, lmsCaido: false },
  circuito: { estado: "CERRADO", fallas: 0 },
  matriculas: new Map(),
  dlq: [],
};

const id = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`);
const corto = () => Math.random().toString(16).slice(2, 10).toUpperCase();
const iso = (t = Date.now()) => new Date(t).toISOString();
const r = (status, datos) => new Promise((ok) => setTimeout(() => ok({ status, datos: structuredClone(datos) }), 60 + Math.random() * 120));
const seccion = (sid) => SECCIONES.find((s) => s[0] === sid);
const vista = (s) => ({
  seccionId: s[0], cursoId: s[1], curso: s[2], docente: s[3], horario: s[4], modalidad: s[5], capacidad: s[6], creditos: s[7],
  precio: s[7] * s[8], prerrequisitos: s[9], cuposDisponibles: st.cupos.get(s[0]), actualizadoEn: st.actualizado.get(s[0]),
});

function abrir() {
  st.abierta = true;
  for (const s of SECCIONES) { st.cupos.set(s[0], s[6]); st.actualizado.set(s[0], iso()); }
  sembrar();
}

// ------------------------------------------------------------------ matrículas
function evento(m, tipo, data = {}, t = Date.now()) {
  const e = {
    tipo, time: iso(t), nube: AZURE.has(tipo) ? "Azure" : "AWS",
    fuente: AZURE.has(tipo) ? "/nexo/pagos/boletas" : "/nexo/matricula/core",
    traceparent: `00-${m.trace}-${corto().toLowerCase()}${corto().toLowerCase()}-01`,
    data: { codigoEstudiante: m.codigo, seccionId: m.secciones[0], ...data },
  };
  m.eventos.push(e);
  const def = RANGO[tipo];
  if (def && def[1] >= m.rango) {
    m.rango = def[1];
    m.estado = def[0] ?? (data.motivo === "PAGO_NO_RECIBIDO" ? "VENCIDA" : "LIBERADA");
  }
  m.actualizadoEn = e.time;
  m.ultimoEvento = tipo;
  Object.assign(m, data._campos || {});
  delete e.data._campos;
}

function paso(m, nombre, inicio, fin, extra = {}) {
  m.pasos.push({ estado: nombre, inicio: iso(inicio), fin: fin ? iso(fin) : null, resultado: fin ? "OK" : "EN_CURSO", duracionMs: fin ? fin - inicio : undefined, ...extra });
}
const cerrarPaso = (m, nombre, t, extra = {}) => {
  const p = [...m.pasos].reverse().find((x) => x.estado === nombre && x.resultado === "EN_CURSO");
  if (p) Object.assign(p, { fin: iso(t), resultado: "OK", duracionMs: t - Date.parse(p.inicio), esperandoCallback: false }, extra);
};
const COMP = {
  LiberarPorVencimiento: "Libera el cupo: la boleta venció sin pago",
  LiberarPorRechazo: "Libera el cupo: el banco rechazó el pago",
  SolicitarDevolucion: "Devuelve el pago: el Sistema Académico rechazó la matrícula",
  LiberarPorMatriculaRechazada: "Libera el cupo tras la devolución",
  PublicarReservaRechazada: "Informa que no hubo cupo",
};
const compensar = (m, nombre, t) => paso(m, nombre, t, t + 300, { compensacion: true, descripcion: COMP[nombre] });
function fallar(m, final, t, error) {
  m.pasos.push({ estado: final, inicio: iso(t), fin: iso(t), resultado: "FALLA", error });
  m.sagaEstado = "FAILED"; m.sagaFin = t;
}
function liberarCupo(m, ids = m.items) {
  for (const sid of ids) { st.cupos.set(sid, st.cupos.get(sid) + 1); st.actualizado.set(sid, iso()); }
}
const precio = (sid) => { const s = seccion(sid); return s[7] * s[8]; };

function iniciar(codigo, secciones, correlationId, t0 = Date.now(), programar = true, excluidas = []) {
  const m = {
    correlationId, codigo, secciones, items: [], rechazadas: [], excluidas, matriculas: [], eventos: [], pasos: [], rango: 0, estado: "SOLICITADA",
    trace: (corto() + corto() + corto() + corto()).toLowerCase(), sagaEstado: "RUNNING", sagaInicio: t0, monto: 0, solicitadaEn: iso(t0),
  };
  st.matriculas.set(correlationId, m);
  evento(m, "MatriculaSolicitada", { secciones, excluidas }, t0);
  paso(m, "ReservarCupo", t0);
  const pasos = [
    [900, () => {
      const t = Date.now();
      for (const sid of secciones) {
        if (st.cupos.get(sid) > 0) { st.cupos.set(sid, st.cupos.get(sid) - 1); st.actualizado.set(sid, iso(t)); m.items.push(sid); }
        else m.rechazadas.push({ seccionId: sid, curso: seccion(sid)[2], motivo: "Sin cupos" });
      }
      if (!m.items.length) {
        m.pasos.at(-1).resultado = "ERROR"; m.pasos.at(-1).error = "SinCupo"; m.pasos.at(-1).fin = iso(t);
        compensar(m, "PublicarReservaRechazada", t); evento(m, "ReservaRechazada", { motivo: "SinCupo" }, t); fallar(m, "ReservaRechazada", t, "SinCupo");
        return false;
      }
      m.monto = m.items.reduce((a, sid) => a + precio(sid), 0);
      m.venceEn = iso(t + MIN_RESERVA * 60000);
      cerrarPaso(m, "ReservarCupo", t);
      evento(m, "ReservaCreada", { venceEn: m.venceEn, secciones: [...m.items], monto: m.monto, rechazadas: m.rechazadas, _campos: { reservadaEn: iso(t) } }, t);
      paso(m, "SolicitarBoleta", t);
      return true;
    }],
    [1600, () => {
      const t = Date.now();
      m.boletaId = `BOL-${corto()}`;
      cerrarPaso(m, "SolicitarBoleta", t);
      evento(m, "BoletaGenerada", { boletaId: m.boletaId, monto: m.monto, moneda: "PEN", cursos: m.items.length }, t);
      paso(m, "EsperarPago", t, null, { esperandoCallback: true });
      m.timerVence = setTimeout(() => vencer(m), Date.parse(m.venceEn) - Date.now());
      return true;
    }],
  ];
  if (!programar) return m;
  let acum = 0;
  (function siguiente(i) {
    if (i >= pasos.length) return;
    acum = pasos[i][0];
    setTimeout(() => { if (pasos[i][1]()) siguiente(i + 1); }, acum);
  })(0);
  return m;
}

function vencer(m) {
  if (m.pagadoEn || m.estado === "LIBERADA") return;
  const t = Date.now();
  const p = m.pasos.find((x) => x.estado === "EsperarPago");
  Object.assign(p, { resultado: "ERROR", error: "States.Timeout", fin: iso(t), esperandoCallback: false });
  compensar(m, "LiberarPorVencimiento", t);
  liberarCupo(m);
  evento(m, "ReservaLiberada", { motivo: "PAGO_NO_RECIBIDO" }, t);
  fallar(m, "ReservaVencida", t, "ReservaVencida");
}

function confirmarPago(m, pagoId, medio) {
  clearTimeout(m.timerVence);
  const t = Date.now();
  m.pagadoEn = iso(t); m.pagoId = pagoId;
  evento(m, "PagoConfirmado", { pagoId, boletaId: m.boletaId, monto: m.monto, medio, _campos: { pagadoEn: iso(t), pagoId } }, t);
  cerrarPaso(m, "EsperarPago", t);
  paso(m, "RegistrarMatricula", t);
  // Un segundo PagoConfirmado (reentrega de Service Bus) llega y se ignora: consumidor idempotente.
  setTimeout(() => { evento(m, "EventoDuplicadoIgnorado", { evento: "PagoConfirmado" }, Date.now()); m.duplicadosIgnorados = (m.duplicadosIgnorados || 0) + 1; }, 700);
  setTimeout(() => registrar(m), st.mocks.saCaido ? 3200 : 1500);
}

function registrar(m) {
  const t = Date.now();
  if (st.mocks.saRechazarMatricula) {
    const p = m.pasos.find((x) => x.estado === "RegistrarMatricula");
    Object.assign(p, { resultado: "ERROR", error: "MatriculaRechazada", causa: "Cruce de horario detectado por el Sistema Académico (simulado)", fin: iso(t) });
    compensar(m, "SolicitarDevolucion", t);
    evento(m, "DevolucionSolicitada", { pagoId: m.pagoId, _campos: { devolucionSolicitadaEn: iso(t) } }, t);
    setTimeout(() => {
      const t2 = Date.now();
      evento(m, "DevolucionRealizada", { devolucionId: `DEV-${corto()}`, pagoId: m.pagoId, monto: m.monto, _campos: { devueltoEn: iso(t2) } }, t2);
      compensar(m, "LiberarPorMatriculaRechazada", t2);
      liberarCupo(m);
      evento(m, "ReservaLiberada", { motivo: "MATRICULA_RECHAZADA" }, t2);
      fallar(m, "MatriculaRechazada", t2, "MatriculaRechazada");
    }, 1200);
    return;
  }
  if (st.mocks.saCaido) { st.circuito = { estado: "ABIERTO", fallas: 5, abiertoEn: iso(t) }; }
  m.matriculas = m.items.map((sid) => ({ seccionId: sid, curso: seccion(sid)[2], matriculaId: `MAT-2027-1-${corto()}` }));
  m.matriculaId = m.matriculas[0].matriculaId;
  cerrarPaso(m, "RegistrarMatricula", t);
  evento(m, "MatriculaConfirmada", { matriculaId: m.matriculaId, matriculas: m.matriculas, _campos: { matriculadoEn: iso(t) } }, t);
  paso(m, "PublicarMatriculaConfirmada", t, t + 180);
  paso(m, "MatriculaCompletada", t + 180, t + 180);
  m.sagaEstado = "SUCCEEDED"; m.sagaFin = t + 180;
  setTimeout(() => altaLms(m), 1500);
}

function altaLms(m, intento = 1) {
  const t = Date.now();
  if (st.mocks.lmsCaido) {
    evento(m, "AltaLmsReintento", { intento }, t);
    m.altaLmsFallidaEn = iso(t);
    if (intento < 3) { setTimeout(() => altaLms(m, intento + 1), 2000 * intento); return; }
    evento(m, "AltaLmsFallida", { motivo: "LMS no disponible: mensaje enviado a la DLQ" }, Date.now());
    st.dlq.push(m.correlationId);
    return;
  }
  evento(m, "AltaLmsRealizada", { inscripcionLmsId: `LMS-${corto().toLowerCase()}`, _campos: { altaLmsEn: iso(t) } }, t);
}

function resumen(m) {
  return {
    correlationId: m.correlationId, codigoEstudiante: m.codigo, seccionId: m.secciones[0], estado: m.estado, ultimoEvento: m.ultimoEvento,
    secciones: m.secciones, seccionesReservadas: m.rango >= 2 ? [...m.items] : undefined, excluidas: m.excluidas, rechazadas: m.rechazadas,
    seccionesMatriculadas: m.matriculas.length ? m.matriculas.map((x) => x.seccionId) : undefined, matriculas: m.matriculas,
    actualizadoEn: m.actualizadoEn, boletaId: m.boletaId, monto: m.monto, venceEn: m.venceEn, pagoId: m.pagoId, matriculaId: m.matriculaId,
    solicitadaEn: m.solicitadaEn, reservadaEn: m.reservadaEn, pagadoEn: m.pagadoEn, matriculadoEn: m.matriculadoEn, altaLmsEn: m.altaLmsEn,
    devueltoEn: m.devueltoEn, devolucionSolicitadaEn: m.devolucionSolicitadaEn, altaLmsFallidaEn: m.altaLmsFallidaEn, duplicadosIgnorados: m.duplicadosIgnorados || 0,
  };
}

// Historial para que los tableros no empiecen vacíos (matrículas de los últimos minutos).
function sembrar() {
  if (st.sembrado) return;
  st.sembrado = true;
  const codigos = ["20231011", "20231012", "20231013", "20231014", "20231015", "20231016", "20231017", "20231018", "20231019", "20231020", "20231021", "20231022", "20231023", "20231024"];
  const sec = ["BDD-201-A", "ISW-301-A", "RED-210-N", "ADM-110-H", "BDD-201-A", "ISW-301-A", "ADM-110-H", "BDD-201-A", "RED-210-N", "ISW-301-A", "BDD-201-A", "ADM-110-H", "ISW-301-A", "RED-210-N"];
  codigos.forEach((c, i) => {
    const t0 = Date.now() - (30 - i * 2) * 60000;
    // Algunas solicitudes llevan dos cursos con una sola boleta.
    const lista = i % 3 === 0 && sec[i] !== "ETI-100-V" ? [sec[i], "ETI-100-V"] : [sec[i]];
    const m = iniciar(c, lista, id(), t0, false);
    const tR = t0 + 900, tB = t0 + 2500;
    for (const sid of lista) st.cupos.set(sid, st.cupos.get(sid) - 1);
    m.items = [...lista]; m.monto = lista.reduce((a, sid) => a + precio(sid), 0);
    m.venceEn = iso(tR + MIN_RESERVA * 60000); m.boletaId = `BOL-${corto()}`;
    cerrarPaso(m, "ReservarCupo", tR); evento(m, "ReservaCreada", { venceEn: m.venceEn, secciones: lista, _campos: { reservadaEn: iso(tR) } }, tR);
    paso(m, "SolicitarBoleta", tR, tB); evento(m, "BoletaGenerada", { boletaId: m.boletaId, monto: m.monto }, tB);
    if (i === 4) { // una reserva vencida
      const tv = Date.parse(m.venceEn);
      paso(m, "EsperarPago", tB, null); Object.assign(m.pasos.at(-1), { resultado: "ERROR", error: "States.Timeout", fin: iso(tv) });
      compensar(m, "LiberarPorVencimiento", tv); for (const sid of lista) st.cupos.set(sid, st.cupos.get(sid) + 1);
      evento(m, "ReservaLiberada", { motivo: "PAGO_NO_RECIBIDO" }, tv); fallar(m, "ReservaVencida", tv, "ReservaVencida");
      return;
    }
    const tP = tB + (40 + i * 9) * 1000, tM = tP + 2200 + i * 150, tL = tM + 1800 + i * 300;
    paso(m, "EsperarPago", tB, tP); m.pagoId = `PAG-${corto()}`;
    evento(m, "PagoConfirmado", { pagoId: m.pagoId, boletaId: m.boletaId, monto: m.monto, _campos: { pagadoEn: iso(tP), pagoId: m.pagoId } }, tP);
    if (i % 5 === 1) { evento(m, "EventoDuplicadoIgnorado", { evento: "PagoConfirmado" }, tP + 500); m.duplicadosIgnorados = 1; }
    m.matriculas = lista.map((sid) => ({ seccionId: sid, curso: seccion(sid)[2], matriculaId: `MAT-2027-1-${corto()}` }));
    m.matriculaId = m.matriculas[0].matriculaId;
    paso(m, "RegistrarMatricula", tP, tM); evento(m, "MatriculaConfirmada", { matriculaId: m.matriculaId, matriculas: m.matriculas, _campos: { matriculadoEn: iso(tM) } }, tM);
    paso(m, "PublicarMatriculaConfirmada", tM, tM + 180); paso(m, "MatriculaCompletada", tM + 180, tM + 180);
    m.sagaEstado = "SUCCEEDED"; m.sagaFin = tM + 180;
    evento(m, "AltaLmsRealizada", { _campos: { altaLmsEn: iso(tL) } }, tL);
  });
  for (const s of SECCIONES) st.actualizado.set(s[0], iso());
}

// Otros estudiantes reservando en paralelo: los cupos cambian solos (cupos en tiempo real).
setInterval(() => {
  if (!st.abierta) return;
  const candidatas = SECCIONES.filter((s) => st.cupos.get(s[0]) > 1 && s[6] > 5);
  const s = candidatas[Math.floor(Math.random() * candidatas.length)];
  if (!s) return;
  st.cupos.set(s[0], st.cupos.get(s[0]) - 1);
  st.actualizado.set(s[0], iso());
}, 7000);

// -------------------------------------------------------------- métricas
function agregar() {
  const todas = [...st.matriculas.values()].map(resumen);
  const porEstado = {};
  for (const x of todas) porEstado[x.estado] = (porEstado[x.estado] || 0) + 1;
  const c = (k) => todas.filter((x) => x[k]).length;
  const dur = (a, b) => (Date.parse(b) - Date.parse(a)) / 1000;
  const e2e = todas.filter((x) => x.altaLmsEn).map((x) => dur(x.solicitadaEn, x.altaLmsEn)).sort((a, b) => a - b);
  const pm = todas.filter((x) => x.pagadoEn && x.matriculadoEn).map((x) => dur(x.pagadoEn, x.matriculadoEn)).sort((a, b) => a - b);
  const pct = (xs, p) => (xs.length ? xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)] : null);
  const prom = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const secs = SECCIONES.map(vista);
  const capacidad = secs.reduce((a, s) => a + s.capacidad, 0);
  const disponibles = secs.reduce((a, s) => a + (s.cuposDisponibles ?? s.capacidad), 0);
  const sagas = [...st.matriculas.values()];
  return {
    total: todas.length, porEstado,
    embudo: [["Solicitadas", "solicitadaEn"], ["Cupo reservado", "reservadaEn"], ["Boleta generada", "boletaId"], ["Pagadas", "pagadoEn"], ["Matriculadas", "matriculadoEn"], ["Alta en LMS", "altaLmsEn"]].map(([etapa, k]) => ({ etapa, valor: c(k) })),
    tiempos: { e2eSeg: { promedio: prom(e2e), p50: pct(e2e, 50), p95: pct(e2e, 95), max: e2e.at(-1) ?? null, muestras: e2e.length }, pagoAMatriculaSeg: { promedio: prom(pm), p95: pct(pm, 95) }, metaSeg: 720 },
    patrones: {
      duplicadosIgnorados: todas.reduce((a, x) => a + x.duplicadosIgnorados, 0), devoluciones: c("devueltoEn"), reservasVencidas: porEstado.VENCIDA || 0,
      pagosRechazados: todas.filter((x) => x.ultimoEvento === "ReservaLiberada" && st.matriculas.get(x.correlationId).eventos.some((e) => e.tipo === "PagoRechazado")).length,
      altasLmsReintentadas: c("altaLmsFallidaEn"), pagosSinMatricula: todas.filter((x) => x.pagadoEn && !x.matriculadoEn && !x.devueltoEn && !x.devolucionSolicitadaEn && dur(x.pagadoEn, iso()) > 120).length,
    },
    ocupacion: { capacidad, disponibles, ocupados: capacidad - disponibles, pct: capacidad ? ((capacidad - disponibles) / capacidad) * 100 : 0, secciones: secs.map((s) => ({ seccionId: s.seccionId, curso: s.curso, capacidad: s.capacidad, disponibles: s.cuposDisponibles ?? s.capacidad })) },
    recientes: todas.sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn)).slice(0, 15),
    saga: { RUNNING: sagas.filter((x) => x.sagaEstado === "RUNNING").length, SUCCEEDED: sagas.filter((x) => x.sagaEstado === "SUCCEEDED").length, FAILED: sagas.filter((x) => x.sagaEstado === "FAILED").length, TIMED_OUT: 0, ABORTED: 0 },
    consultadoEn: iso(),
  };
}

// ------------------------------------------------------------------ API
export async function apiDemo(metodo, ruta, cuerpo = {}, cabeceras = {}, sesion = null) {
  const [camino, qs] = ruta.split("?");
  const p = camino.split("/").filter(Boolean);
  const q = new URLSearchParams(qs || "");
  const clave = `${metodo} /${p.join("/")}`;

  // Autorización por grupo, como en el backend (la oferta es pública).
  const grupos = sesion?.grupos || [];
  const op = grupos.includes("operaciones");
  const mesa = op || grupos.includes("mesa-ayuda");
  const duenoDe = (codigo) => mesa || sesion?.usuario === codigo;
  if (!camino.startsWith("/movil/oferta")) {
    if (!sesion) return r(401, { message: "Unauthorized" });
    if (p[0] === "admin" && !op) return r(403, { mensaje: "Tu rol no tiene acceso a esta opción" });
    if (["/mesa/metricas", "/mesa/salud"].includes(camino) && !mesa) return r(403, { mensaje: "Tu rol no tiene acceso a esta opción" });
  }

  if (metodo === "GET" && camino === "/movil/oferta") {
    const secciones = st.abierta ? SECCIONES.map(vista) : [];
    const contingencia = st.circuito.estado !== "CERRADO";
    return r(200, {
      secciones, actualizadoEn: secciones.reduce((m, s) => (s.actualizadoEn > m ? s.actualizadoEn : m), ""), fuente: "vista-oferta", modoContingencia: contingencia,
      sistemaAcademico: { circuito: st.circuito.estado }, mensaje: contingencia ? "El Sistema Académico no responde: se muestran los cupos con su hora de actualización." : "Cupos actualizados por eventos (5 s o menos).",
    });
  }
  if (metodo === "GET" && p[0] === "movil" && p[1] === "elegibilidad") {
    if (!duenoDe(p[2])) return r(403, { mensaje: "Solo puedes consultar tu propia elegibilidad" });
    const a = ALUMNOS[p[2]];
    const s = seccion(q.get("seccionId"));
    if (!s) return r(404, { mensaje: "La sección no existe" });
    if (st.mocks.saCaido) {
      st.circuito = { estado: "ABIERTO", fallas: 5, abiertoEn: iso() };
      return r(200, { elegible: true, provisional: true, fuente: "fallback", motivos: [], mensaje: "El Sistema Académico no responde; los requisitos se validan al registrar la matrícula." });
    }
    if (!a) return r(200, { elegible: true, provisional: false, motivos: [] });
    const motivos = [];
    if (!a.activo) motivos.push("El estudiante no está activo en el ciclo");
    if (a.deuda) motivos.push("Tiene deuda vencida en el Módulo Financiero");
    const faltan = s[9].filter((x) => !a.aprobados.includes(x));
    if (faltan.length) motivos.push(`Le faltan prerrequisitos: ${faltan.join(", ")}`);
    return r(200, { elegible: !motivos.length, provisional: false, fuente: "sistema-academico", estudiante: a.nombre, motivos });
  }
  if (clave === "POST /movil/matriculas") {
    const codigo = cuerpo.codigoEstudiante || sesion?.usuario;
    if (!duenoDe(codigo)) return r(403, { mensaje: "Solo puedes operar con tu propio código de estudiante" });
    const corr = cabeceras["idempotency-key"] || id();
    if (st.matriculas.has(corr)) { const m = st.matriculas.get(corr); return r(202, { correlationId: corr, estado: "EN_PROCESO", duplicado: true, secciones: m.secciones, excluidas: m.excluidas }); }
    const pedidas = [...new Set(cuerpo.secciones || [cuerpo.seccionId])].filter(Boolean);
    if (!pedidas.length) return r(400, { mensaje: "codigoEstudiante y al menos una sección son obligatorios" });
    const secs = pedidas.map(seccion);
    if (secs.some((x) => !x)) return r(404, { mensaje: "La sección no existe" });
    const cursos = new Set();
    for (const x of secs) { if (cursos.has(x[1])) return r(422, { mensaje: `Elegiste dos secciones de ${x[2]}: deja solo una` }); cursos.add(x[1]); }
    const cruces = [];
    secs.forEach((a, i) => secs.slice(i + 1).forEach((b) => { if (cruzan(a[4], b[4])) cruces.push({ secciones: [a[0], b[0]], detalle: `${a[2]} (${a[4]}) y ${b[2]} (${b[4]})` }); }));
    if (cruces.length) return r(422, { mensaje: "Hay cursos con cruce de horario en tu selección", cruces });
    // Matrícula parcial: requisitos, cruce con lo ya matriculado y cupos.
    const activas = [...st.matriculas.values()].filter((m) => m.codigo === codigo && !["VENCIDA", "LIBERADA", "RECHAZADA", "DEVUELTA"].includes(m.estado))
      .flatMap((m) => (m.matriculas.length ? m.matriculas.map((x) => x.seccionId) : m.items.length ? m.items : m.secciones)).map(seccion);
    const a = ALUMNOS[codigo];
    const elegibles = [];
    const excluidas = [];
    for (const x of secs) {
      const motivos = [];
      if (a && !st.mocks.saCaido) {
        if (!a.activo) motivos.push("El estudiante no está activo en el ciclo");
        if (a.deuda) motivos.push("Tiene deuda vencida en el Módulo Financiero");
        const faltan = x[9].filter((pr) => !a.aprobados.includes(pr));
        if (faltan.length) motivos.push(`Le faltan prerrequisitos: ${faltan.join(", ")}`);
      }
      const mismo = activas.find((y) => y[1] === x[1]);
      if (mismo) motivos.push(`Ya tienes ${mismo[2]} en la sección ${mismo[0]}`);
      const cruce = activas.find((y) => y[1] !== x[1] && cruzan(y[4], x[4]));
      if (cruce) motivos.push(`Se cruza con ${cruce[2]} (${cruce[4]}), que ya tienes`);
      if (st.cupos.get(x[0]) <= 0) motivos.push("Sin cupos");
      if (motivos.length) excluidas.push({ seccionId: x[0], curso: x[2], motivos }); else elegibles.push(x[0]);
    }
    if (!elegibles.length) {
      const motivos = [...new Set(excluidas.flatMap((x) => x.motivos))];
      return r(motivos.every((mo) => mo === "Sin cupos") ? 409 : 422, { mensaje: "No cumples los requisitos de las secciones elegidas", motivos, excluidas });
    }
    iniciar(codigo, elegibles, corr, Date.now(), true, excluidas);
    return r(202, { correlationId: corr, estado: "EN_PROCESO", secciones: elegibles, excluidas, elegibilidad: { provisional: st.mocks.saCaido } });
  }
  if (metodo === "GET" && p[0] === "movil" && p[1] === "matriculas") {
    const m = st.matriculas.get(p[2]);
    if (!m) return r(404, { mensaje: "No hay eventos para ese ID de correlación (aún)" });
    if (!duenoDe(m.codigo)) return r(403, { mensaje: "Solo puedes ver tus propias matrículas" });
    const x = resumen(m);
    return r(200, {
      correlationId: m.correlationId, estado: m.estado, seccionId: x.seccionId, secciones: m.secciones, seccionesReservadas: x.seccionesReservadas ?? null,
      excluidas: m.excluidas, rechazadas: m.rechazadas, matriculas: m.matriculas, montoDevueltoParcial: null,
      boletaId: m.boletaId, monto: m.monto, venceEn: m.venceEn, matriculaId: m.matriculaId, lineaDeTiempo: m.eventos.map((e) => ({ tipo: e.tipo, time: e.time })),
    });
  }
  if (metodo === "GET" && p[0] === "mesa" && p[1] === "trazabilidad") {
    const m = st.matriculas.get(p[2]);
    if (!m) return r(404, { mensaje: "No hay eventos para ese ID de correlación (aún)" });
    if (!duenoDe(m.codigo)) return r(403, { mensaje: "Solo puedes ver tus propias matrículas" });
    return r(200, { resumen: resumen(m), eventos: m.eventos, saga: { consola: null } });
  }
  if (metodo === "GET" && p[0] === "mesa" && p[1] === "estudiantes") {
    if (!duenoDe(p[2])) return r(403, { mensaje: "Solo puedes ver tus propias matrículas" });
    return r(200, { codigoEstudiante: p[2], matriculas: [...st.matriculas.values()].filter((m) => m.codigo === p[2]).map(resumen).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn)) });
  }
  if (metodo === "GET" && p[0] === "mesa" && p[1] === "saga") {
    const m = st.matriculas.get(p[2]);
    if (!m) return r(404, { mensaje: "No existe una ejecución de la SAGA" });
    if (!duenoDe(m.codigo)) return r(403, { mensaje: "Solo puedes ver tus propias matrículas" });
    return r(200, {
      correlationId: m.correlationId, estado: m.sagaEstado, inicio: iso(m.sagaInicio), fin: m.sagaFin ? iso(m.sagaFin) : null,
      duracionMs: (m.sagaFin || Date.now()) - m.sagaInicio, pasos: m.pasos,
      caminoFeliz: ["ReservarCupo", "SolicitarBoleta", "EsperarPago", "RegistrarMatricula", "PublicarMatriculaConfirmada", "MatriculaCompletada"], consola: null,
    });
  }
  if (clave === "GET /mesa/metricas") return r(200, agregar());
  if (clave === "GET /mesa/salud") {
    if (!st.mocks.saCaido && st.circuito.estado !== "CERRADO") st.circuito = { estado: "CERRADO", fallas: 0 };
    return r(200, { sistemaAcademico: st.circuito, colaLms: { visibles: 0, enVuelo: st.mocks.lmsCaido ? 1 : 0 }, dlqLms: { visibles: st.dlq.length, enVuelo: 0 }, mocks: st.mocks, consultadoEn: iso() });
  }
  if (clave === "PUT /admin/mocks") { Object.assign(st.mocks, cuerpo); return r(200, st.mocks); }
  if (clave === "POST /admin/campana/abrir") { abrir(); return r(200, { mensaje: "Campaña abierta: oferta y cupos cargados", secciones: SECCIONES.length }); }
  if (clave === "POST /admin/lms/reprocesar") {
    const movidos = st.dlq.length;
    if (!st.mocks.lmsCaido) for (const c of st.dlq.splice(0)) altaLms(st.matriculas.get(c));
    return r(200, { movidos: st.mocks.lmsCaido ? 0 : movidos });
  }
  if (clave === "POST /admin/analitica/exportar") {
    const filas = [...st.matriculas.values()].reduce((a, m) => a + m.eventos.length, 0);
    return r(200, { objetos: Math.ceil(filas / 40), filas, errores: 0 });
  }
  return r(404, { mensaje: `Ruta no simulada: ${clave}` });
}

export async function pagarDemo(boletaId, cuerpo) {
  const m = [...st.matriculas.values()].find((x) => x.boletaId === boletaId);
  if (!m) return r(404, { mensaje: "Boleta no encontrada" });
  if (m.pagoId) return r(200, { mensaje: "La boleta ya estaba pagada: no se realizó un segundo cobro", boletaId, pagoId: m.pagoId, cobroDuplicadoEvitado: true });
  if (m.rechazada) return r(409, { mensaje: "La boleta ya fue rechazada por el banco", boletaId, estado: "RECHAZADA" });
  if (m.estado === "VENCIDA") return r(409, { mensaje: "La reserva venció", boletaId });
  if (cuerpo.resultado === "RECHAZADO") {
    m.rechazada = true;
    clearTimeout(m.timerVence);
    const t = Date.now();
    evento(m, "PagoRechazado", { boletaId, motivo: cuerpo.motivo }, t);
    const p = m.pasos.find((x) => x.estado === "EsperarPago");
    Object.assign(p, { resultado: "ERROR", error: "PagoRechazado", causa: cuerpo.motivo, fin: iso(t), esperandoCallback: false });
    setTimeout(() => { const t2 = Date.now(); compensar(m, "LiberarPorRechazo", t2); liberarCupo(m); evento(m, "ReservaLiberada", { motivo: "PAGO_RECHAZADO" }, t2); fallar(m, "PagoRechazado", t2, "PagoRechazado"); }, 900);
    return r(200, { boletaId, estado: "RECHAZADA", motivo: cuerpo.motivo });
  }
  const pagoId = `PAG-${corto()}`;
  m.pagoId = pagoId;
  setTimeout(() => confirmarPago(m, pagoId, cuerpo.medio?.tipo), 500);
  return r(201, { boletaId, pagoId, autorizacion: `AUT-${pagoId.slice(4)}`, estado: "PAGADA", monto: m.monto, moneda: "PEN", pagadaEn: iso(), medioPago: { tipo: cuerpo.medio?.tipo, marca: cuerpo.medio?.marca ?? null, ultimos4: cuerpo.medio?.ultimos4 ?? null } });
}

abrir();
