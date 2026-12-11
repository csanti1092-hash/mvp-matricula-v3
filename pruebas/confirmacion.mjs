#!/usr/bin/env node
// Pruebas de confirmación del ADR contra el MVP desplegado.
//   node pruebas/confirmacion.mjs [feliz|carrito|login|doble-pago|evento-repetido|ultimo-cupo|caos-sa|caos-lms|compensacion|todas|token]
// Variables (las llena el workflow pruebas.yml desde terraform output): API_URL, PAGOS_URL, PAGOS_KEY
// v4 (login con Cognito): COGNITO_CLIENT_ID, CLAVE_DEMO y AWS_REGION. Las pruebas ingresan como
// "operador" (Operaciones TI puede actuar en nombre de cualquier estudiante de prueba).
const API = process.env.API_URL;
const PAGOS = process.env.PAGOS_URL;
const PAGOS_KEY = process.env.PAGOS_KEY;
const COGNITO_CLIENT_ID = process.env.COGNITO_CLIENT_ID || "";
const CLAVE_DEMO = process.env.CLAVE_DEMO || "";
const REGION = process.env.AWS_REGION || "us-east-1";

/** Inicia sesión en Cognito (USER_PASSWORD_AUTH) y devuelve el ID token. */
async function login(usuario, clave = CLAVE_DEMO) {
  const r = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, {
    method: "POST",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "AWSCognitoIdentityProviderService.InitiateAuth" },
    body: JSON.stringify({ AuthFlow: "USER_PASSWORD_AUTH", ClientId: COGNITO_CLIENT_ID, AuthParameters: { USERNAME: usuario, PASSWORD: clave } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Login de ${usuario} falló: ${j.__type ?? r.status} ${j.message ?? ""}`);
  return j.AuthenticationResult.IdToken;
}
let TOKEN = process.env.TOKEN || "";
if (!TOKEN && COGNITO_CLIENT_ID && CLAVE_DEMO) TOKEN = await login("operador");
if (process.argv[2] === "token") { console.log(TOKEN); process.exit(TOKEN ? 0 : 1); }
if (!API || !PAGOS) {
  console.error("Faltan API_URL y PAGOS_URL (ver .github/workflows/pruebas.yml)");
  process.exit(2);
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const verde = (t) => `\x1b[32m${t}\x1b[0m`;
const rojo = (t) => `\x1b[31m${t}\x1b[0m`;
let fallas = 0;
function afirmar(condicion, mensaje) {
  console.log(`  ${condicion ? verde("✔") : rojo("✘")} ${mensaje}`);
  if (!condicion) fallas++;
}

async function api(metodo, ruta, cuerpo, cabeceras = {}, token = TOKEN) {
  const r = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...cabeceras },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  return { status: r.status, datos: await r.json().catch(() => ({})) };
}

async function pagar(boletaId, resultado = "APROBADO") {
  const r = await fetch(`${PAGOS}/api/pasarela/boletas/${boletaId}/pagar`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resultado }),
  });
  return { status: r.status, datos: await r.json().catch(() => ({})) };
}

async function mocks(cambios) {
  return api("PUT", "/admin/mocks", cambios);
}

/** Espera hasta que el estado de la matrícula cumpla la condición. */
async function esperar(id, cond, segundos = 120) {
  const fin = Date.now() + segundos * 1000;
  let ultimo = {};
  while (Date.now() < fin) {
    const { status, datos } = await api("GET", `/movil/matriculas/${id}`);
    if (status === 200) {
      ultimo = datos;
      if (cond(datos)) return datos;
    }
    await dormir(2000);
  }
  return ultimo;
}

/** Inicia una solicitud con una sección o con varias (v4: una sola boleta). */
async function iniciar(codigoEstudiante, secciones) {
  const cuerpo = Array.isArray(secciones) ? { codigoEstudiante, secciones } : { codigoEstudiante, seccionId: secciones };
  return api("POST", "/movil/matriculas", cuerpo, { "idempotency-key": crypto.randomUUID() });
}

const codigoPrueba = () => `2${String(Date.now()).slice(-7)}`;

// ---------------------------------------------------------------------------
const pruebas = {
  async feliz() {
    console.log("\n▶ Flujo completo con dos cursos y una sola boleta: reserva → pago → matrícula → LMS (meta < 12 min)");
    const t0 = Date.now();
    // Las pantallas de la consola leen estas APIs: un 500 aquí deja al estudiante sin oferta.
    const oferta = await api("GET", "/movil/oferta", undefined, {}, "");
    afirmar(oferta.status === 200 && oferta.datos.secciones?.length > 0, `GET /movil/oferta (pública) → ${oferta.status} (${oferta.datos.secciones?.length ?? 0} secciones)`);
    const ini = await iniciar(codigoPrueba(), ["BDD-201-A", "ADM-110-H"]);
    afirmar(ini.status === 202 && ini.datos.secciones?.length === 2, `POST /movil/matriculas con 2 cursos → ${ini.status} (${ini.datos.secciones?.join(", ") ?? ini.datos.mensaje})`);
    const conBoleta = await esperar(ini.datos.correlationId, (d) => d.boletaId);
    afirmar(!!conBoleta.boletaId && Number(conBoleta.monto) === 840 + 570, `Boleta única en Azure: ${conBoleta.boletaId} por S/ ${conBoleta.monto}`);
    const p = await pagar(conBoleta.boletaId);
    afirmar(p.status === 201, `Pasarela confirma el pago ${p.datos.pagoId}`);
    const fin = await esperar(ini.datos.correlationId, (d) => d.estado === "COMPLETADA" && d.matriculas?.length === 2, 180);
    const min = ((Date.now() - t0) / 60000).toFixed(2);
    afirmar(fin.estado === "COMPLETADA", `Estado final ${fin.estado} en ${min} min`);
    afirmar(fin.matriculas?.length === 2, `Matrículas registradas: ${fin.matriculas?.map((m) => m.seccionId).join(", ")}`);
    const saga = await api("GET", `/mesa/saga/${ini.datos.correlationId}`);
    afirmar(saga.status === 200 && saga.datos.estado === "SUCCEEDED", `GET /mesa/saga → ${saga.status} ${saga.datos.estado ?? saga.datos.mensaje ?? ""}`);
    const met = await api("GET", "/mesa/metricas");
    afirmar(met.status === 200 && met.datos.total > 0, `GET /mesa/metricas → ${met.status} (${met.datos.total ?? 0} matrículas)`);
    return ini.datos.correlationId;
  },

  async carrito() {
    console.log("\n▶ Carrito: cruce de horario y matrícula parcial (v4)");
    const cruce = await iniciar(codigoPrueba(), ["BDD-201-A", "CLD-320-A"]);
    afirmar(cruce.status === 422 && cruce.datos.cruces?.length === 1, `Cruce Bases de Datos / Nube rechazado → ${cruce.status} ${cruce.datos.cruces?.[0]?.detalle ?? cruce.datos.mensaje}`);
    const dos = await iniciar(codigoPrueba(), ["ISW-301-A", "ISW-301-B"]);
    afirmar(dos.status === 422, `Dos secciones del mismo curso → ${dos.status}`);
    // El estudiante ya tiene Bases de Datos (jueves 19-22): Nube (jueves 20-23) se excluye, Ética sigue.
    const codigo = codigoPrueba();
    const primera = await iniciar(codigo, "BDD-201-A");
    await esperar(primera.datos.correlationId, (d) => d.estado === "RESERVADA" || d.boletaId, 60);
    const parcial = await iniciar(codigo, ["CLD-320-A", "ETI-100-V"]);
    afirmar(parcial.status === 202 && parcial.datos.secciones?.join() === "ETI-100-V", `Matrícula parcial: sigue ${parcial.datos.secciones?.join(", ")}`);
    afirmar(parcial.datos.excluidas?.[0]?.seccionId === "CLD-320-A", `Excluida: ${parcial.datos.excluidas?.[0]?.seccionId} (${parcial.datos.excluidas?.[0]?.motivos?.join("; ")})`);
  },

  async login() {
    console.log("\n▶ Login con Cognito: cada alumno solo opera su propia matrícula (v4)");
    if (!COGNITO_CLIENT_ID || !CLAVE_DEMO) { console.log("  (omitida: falta COGNITO_CLIENT_ID o CLAVE_DEMO)"); return; }
    const sin = await api("POST", "/movil/matriculas", { secciones: ["BDD-201-A"] }, {}, "");
    afirmar(sin.status === 401, `Sin token → ${sin.status}`);
    const ana = await login("20231001");
    const otro = await api("POST", "/movil/matriculas", { codigoEstudiante: "20231002", secciones: ["BDD-201-A"] }, { "idempotency-key": crypto.randomUUID() }, ana);
    afirmar(otro.status === 403, `Ana intenta matricular a Bruno → ${otro.status}`);
    const met = await api("GET", "/mesa/metricas", undefined, {}, ana);
    afirmar(met.status === 403, `Ana intenta ver métricas de Operaciones → ${met.status}`);
    const mesa = await login("mesa");
    const salud = await api("GET", "/mesa/salud", undefined, {}, mesa);
    afirmar(salud.status === 200, `Mesa de Ayuda ve la salud de dependencias → ${salud.status}`);
    const abrir = await api("POST", "/admin/campana/abrir", undefined, {}, mesa);
    afirmar(abrir.status === 403, `Mesa de Ayuda intenta abrir la campaña → ${abrir.status}`);
  },

  async "doble-pago"() {
    console.log("\n▶ Doble clic en Pagar: un solo cobro (2,100 pagos duplicados en el AS-IS)");
    const ini = await iniciar(codigoPrueba(), "ADM-110-H");
    const d = await esperar(ini.datos.correlationId, (x) => x.boletaId);
    const [a, b] = await Promise.all([pagar(d.boletaId), pagar(d.boletaId)]);
    const cobros = [a, b].filter((r) => r.status === 201).length;
    afirmar(cobros === 1, `Cobros realizados: ${cobros} (el otro intento: ${JSON.stringify((a.status === 201 ? b : a).datos.mensaje)})`);
    const fin = await esperar(ini.datos.correlationId, (x) => x.estado === "COMPLETADA", 180);
    afirmar(fin.estado === "COMPLETADA", `Matrícula ${fin.estado} con un solo pago`);
  },

  async "evento-repetido"() {
    console.log("\n▶ El mismo evento PagoConfirmado entregado dos veces (I6-RNF1)");
    if (!PAGOS_KEY) { console.log("  (omitida: falta PAGOS_KEY)"); return; }
    const id = await pruebas.feliz();
    const { datos: antes } = await api("GET", `/mesa/trazabilidad/${id}`);
    const r = await fetch(`${PAGOS}/api/operaciones/boletas/${antes.resumen.boletaId}/reenviar?tipo=PagoConfirmado`, {
      method: "POST", headers: { "x-functions-key": PAGOS_KEY },
    });
    afirmar(r.status === 202, `Azure vuelve a publicar el mismo CloudEvent (HTTP ${r.status})`);
    let despues;
    for (let i = 0; i < 30; i++) {
      await dormir(3000);
      ({ datos: despues } = await api("GET", `/mesa/trazabilidad/${id}`));
      if (despues.resumen.duplicadosIgnorados) break;
    }
    afirmar((despues.resumen.duplicadosIgnorados || 0) >= 1, `Duplicados ignorados por idempotencia: ${despues.resumen.duplicadosIgnorados || 0}`);
    const matriculas = despues.eventos.filter((e) => e.tipo === "MatriculaConfirmada").length;
    const devoluciones = despues.eventos.filter((e) => e.tipo === "DevolucionSolicitada").length;
    afirmar(matriculas === 1 && devoluciones === 0, `MatriculaConfirmada = ${matriculas}, devoluciones = ${devoluciones}`);
  },

  async "ultimo-cupo"() {
    console.log("\n▶ Último cupo: 5 estudiantes a la vez por MAT-150-A (capacidad 1)");
    await api("POST", "/admin/campana/abrir");
    await dormir(6000); // la vista se actualiza por eventos en ≤ 5 s
    const inicios = await Promise.all(Array.from({ length: 5 }, (_, i) => iniciar(`2${String(Date.now() + i).slice(-7)}`, "MAT-150-A")));
    const ids = inicios.filter((r) => r.status === 202).map((r) => r.datos.correlationId);
    const finales = await Promise.all(ids.map((id) => esperar(id, (d) => ["RESERVADA", "BOLETA_GENERADA", "RECHAZADA"].includes(d.estado), 60)));
    const ganadores = finales.filter((d) => d.estado !== "RECHAZADA").length;
    afirmar(ganadores === 1, `Reservas logradas: ${ganadores}; rechazadas: ${finales.length - ganadores}`);
    const { datos } = await api("GET", "/movil/oferta/MAT-150-A");
    afirmar(datos.seccion.cuposDisponibles === 0, `Cupos en la vista: ${datos.seccion.cuposDisponibles} (nunca negativo)`);
  },

  async "caos-sa"() {
    console.log("\n▶ Sistema Académico caído: circuit breaker y fallback (I5-RNF2)");
    await mocks({ saCaido: true, saLatenciaMs: 4000 });
    for (let i = 0; i < 6; i++) await api("GET", "/movil/elegibilidad/20231001?seccionId=BDD-201-A");
    const { datos: salud } = await api("GET", "/mesa/salud");
    afirmar(salud.sistemaAcademico.estado === "ABIERTO", `Circuito: ${salud.sistemaAcademico.estado} tras ${salud.sistemaAcademico.fallas} fallas`);
    const t = Date.now();
    const { datos: oferta } = await api("GET", "/movil/oferta");
    afirmar(oferta.modoContingencia && Date.now() - t < 2000, `Oferta en contingencia con hora ${oferta.actualizadoEn} en ${Date.now() - t} ms`);
    const { datos: eleg } = await api("GET", "/movil/elegibilidad/20231001?seccionId=BDD-201-A");
    afirmar(eleg.provisional === true, `Elegibilidad con fallback: provisional = ${eleg.provisional}`);
    await mocks({ saCaido: false });
    console.log("  … esperando 65 s a que el circuito pruebe de nuevo");
    await dormir(65000);
    await api("GET", "/movil/elegibilidad/20231001?seccionId=BDD-201-A");
    const { datos: salud2 } = await api("GET", "/mesa/salud");
    afirmar(salud2.sistemaAcademico.estado === "CERRADO", `Circuito recuperado solo: ${salud2.sistemaAcademico.estado}`);
  },

  async "caos-lms"() {
    console.log("\n▶ LMS caído: 5 reintentos, DLQ y reproceso (I9-RNF1)");
    await mocks({ lmsCaido: true });
    const ini = await iniciar(codigoPrueba(), "RED-210-N");
    const d = await esperar(ini.datos.correlationId, (x) => x.boletaId);
    await pagar(d.boletaId);
    const m = await esperar(ini.datos.correlationId, (x) => x.estado === "MATRICULADA", 120);
    afirmar(m.estado === "MATRICULADA", "Matrícula registrada aunque el LMS esté caído");
    console.log("  … esperando que los 5 intentos terminen en la DLQ (~2 min)");
    let salud;
    for (let i = 0; i < 60; i++) {
      await dormir(5000);
      ({ datos: salud } = await api("GET", "/mesa/salud"));
      if (salud.dlqLms.visibles > 0) break;
    }
    afirmar(salud.dlqLms.visibles > 0, `Mensajes en la DLQ del LMS: ${salud.dlqLms.visibles}`);
    await mocks({ lmsCaido: false });
    const r = await api("POST", "/admin/lms/reprocesar");
    afirmar(r.datos.movidos > 0, `Reprocesados: ${r.datos.movidos}`);
    const fin = await esperar(ini.datos.correlationId, (x) => x.estado === "COMPLETADA", 120);
    afirmar(fin.estado === "COMPLETADA", `Alta en el LMS tras el reproceso: ${fin.estado}`);
  },

  async analitica() {
    console.log("\n▶ Eventos de ambas nubes -> S3 bronze -> BigQuery (exportador con Workload Identity Federation, D13)");
    await pruebas.feliz();
    console.log("  … esperando 90 s a que el archivador bronze (SQS + Lambda) escriba el lote en S3");
    await dormir(90000);
    const r = await api("POST", "/admin/analitica/exportar");
    afirmar(r.status === 200, `POST /admin/analitica/exportar → ${r.status} ${r.datos.mensaje ?? r.datos.message ?? ""}`);
    afirmar((r.datos.filas ?? 0) > 0 && (r.datos.errores ?? 1) === 0, `Filas enviadas a BigQuery: ${r.datos.filas ?? 0}, errores: ${r.datos.errores ?? "?"}`);
  },

  async compensacion() {
    console.log("\n▶ El Sistema Académico rechaza la matrícula: devolución y liberación del cupo (SAGA)");
    await mocks({ saRechazarMatricula: true });
    const ini = await iniciar(codigoPrueba(), "ISW-301-A");
    const d = await esperar(ini.datos.correlationId, (x) => x.boletaId);
    await pagar(d.boletaId);
    const fin = await esperar(ini.datos.correlationId, (x) => x.estado === "DEVUELTA", 120);
    await mocks({ saRechazarMatricula: false });
    afirmar(fin.estado === "DEVUELTA", `Estado final ${fin.estado}`);
    const tipos = fin.lineaDeTiempo.map((e) => e.tipo);
    afirmar(tipos.includes("ReservaLiberada") && tipos.includes("DevolucionRealizada"), "Se liberó el cupo y Azure confirmó la devolución");
  },
};

const pedido = process.argv[2] || "todas";
const orden = pedido === "todas" ? ["feliz", "carrito", "login", "doble-pago", "evento-repetido", "ultimo-cupo", "compensacion", "caos-lms", "caos-sa"] : [pedido];
const ofertaInicial = await api("GET", "/movil/oferta");
if (!ofertaInicial.datos.secciones?.length) {
  console.log("Abriendo campaña (no había oferta cargada)…");
  await api("POST", "/admin/campana/abrir");
  await dormir(6000);
}
for (const p of orden) {
  if (!pruebas[p]) { console.error(`Prueba desconocida: ${p}`); process.exit(2); }
  try { await pruebas[p](); } catch (e) { afirmar(false, `${p} lanzó ${e.message}`); }
}
console.log(fallas ? rojo(`\n${fallas} verificación(es) fallaron`) : verde("\nTodas las verificaciones pasaron"));
process.exit(fallas ? 1 : 0);
