// Dominio Matrícula: Reservas, pasos de la SAGA (D07) y confirmación de pago idempotente (D08).
// v4: una solicitud puede incluir varios cursos con una sola boleta (matrícula parcial).
import { randomUUID } from "node:crypto";
import { GetCommand, PutCommand, UpdateCommand, TransactWriteCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { StartExecutionCommand, SendTaskSuccessCommand, SendTaskFailureCommand } from "@aws-sdk/client-sfn";
import { ddb, sfn, env } from "../lib/aws.mjs";
import { publicar, traceparent as nuevoTrace } from "../lib/eventos.mjs";
import { unaSolaVez } from "../lib/idempotencia.mjs";
import { evaluarElegibilidad } from "../lib/elegibilidad.mjs";
import { sistemaAcademico, pagos } from "../lib/clientes.mjs";
import { ErrorNombrado, log, respuesta, leerCuerpo, cabecera, ahoraIso } from "../lib/util.mjs";
import { codigoAutorizado } from "../lib/auth.mjs";
import { crucesEntre, seCruzan } from "../lib/horario.mjs";

const candado = (codigo, seccionId) => `CANDADO#${codigo}#${seccionId}`;
const leerReserva = async (id) => (await ddb.send(new GetCommand({ TableName: env.tablaReservas, Key: { pk: id } }))).Item;

// ---------------------------------------------------------------------------
// API de Canal Móvil: POST /movil/matriculas  -> inicia la SAGA
// Cuerpo: { codigoEstudiante, secciones: ["BDD-201-A", "ADM-110-H"] }  (o seccionId, formato v3)
// Varios cursos, una sola boleta. Matrícula parcial: las secciones que no se pueden tomar
// (requisitos, cruce con lo ya matriculado, sin cupo) se excluyen y se informan; el resto sigue.
// ---------------------------------------------------------------------------
export const MAX_CURSOS = 6;
const ESTADOS_INACTIVOS = new Set(["VENCIDA", "LIBERADA", "RECHAZADA", "DEVUELTA", "PAGO_RECHAZADO"]);

/** Secciones que el estudiante ya tiene (reservadas, pagadas o matriculadas) en otras solicitudes. */
async function seccionesActivas(codigoEstudiante, correlationIdActual) {
  const r = await ddb.send(new QueryCommand({
    TableName: env.tablaTrazabilidad, IndexName: "porEstudiante",
    KeyConditionExpression: "codigoEstudiante = :c", ExpressionAttributeValues: { ":c": codigoEstudiante },
  }));
  const ids = new Set();
  for (const m of r.Items || []) {
    if (m.correlationId === correlationIdActual || ESTADOS_INACTIVOS.has(m.estado)) continue;
    for (const s of m.seccionesMatriculadas || m.seccionesReservadas || m.secciones || [m.seccionId]) if (s) ids.add(s);
  }
  const vistas = await Promise.all([...ids].map((seccionId) => ddb.send(new GetCommand({ TableName: env.tablaVista, Key: { seccionId } }))));
  return vistas.map((v) => v.Item).filter(Boolean);
}

export const iniciarMatricula = async (evento) => {
  const cuerpo = leerCuerpo(evento);
  const auth = codigoAutorizado(evento, cuerpo.codigoEstudiante);
  if (auth.error) return auth.error;
  const codigoEstudiante = auth.codigo;
  const pedidas = [...new Set((Array.isArray(cuerpo.secciones) ? cuerpo.secciones : [cuerpo.seccionId]).filter(Boolean).map(String))];
  if (!codigoEstudiante || !pedidas.length) return respuesta(400, { mensaje: "codigoEstudiante y al menos una sección son obligatorios" });
  if (pedidas.length > MAX_CURSOS) return respuesta(400, { mensaje: `Puedes matricular hasta ${MAX_CURSOS} cursos por solicitud` });

  // Idempotency-Key del cliente = ID de correlación. Un doble clic no crea otra matrícula.
  const clave = cabecera(evento, "idempotency-key");
  if (clave && !/^[A-Za-z0-9_-]{8,64}$/.test(clave)) return respuesta(400, { mensaje: "Idempotency-Key inválida" });
  const correlationId = clave || randomUUID();
  const trace = nuevoTrace(cabecera(evento, "traceparent"));

  // 1. Elegibilidad por sección (una sola consulta del estudiante al Sistema Académico).
  const cache = {};
  const evals = await Promise.all(pedidas.map((s) => evaluarElegibilidad(codigoEstudiante, s, cache)));
  const noExiste = evals.find((e) => e.seccionNoExiste);
  if (noExiste) return respuesta(404, { mensaje: noExiste.motivos[0] });
  const secciones = evals.map((e) => e.seccion);

  // 2. Reglas del carrito: no dos secciones del mismo curso ni horarios cruzados entre sí.
  const cursos = new Map();
  for (const s of secciones) {
    if (cursos.has(s.cursoId)) return respuesta(422, { mensaje: `Elegiste dos secciones de ${s.curso} (${cursos.get(s.cursoId)} y ${s.seccionId}): deja solo una` });
    cursos.set(s.cursoId, s.seccionId);
  }
  const cruces = crucesEntre(secciones);
  if (cruces.length) {
    return respuesta(422, {
      mensaje: "Hay cursos con cruce de horario en tu selección",
      cruces: cruces.map(([a, b]) => ({ secciones: [a.seccionId, b.seccionId], detalle: `${a.curso} (${a.horario}) y ${b.curso} (${b.horario})` })),
    });
  }

  // 3. Matrícula parcial: se excluyen las secciones que no se pueden tomar y se informa el motivo.
  const activas = await seccionesActivas(codigoEstudiante, correlationId);
  const elegibles = [];
  const excluidas = [];
  evals.forEach((e, i) => {
    const s = secciones[i];
    const motivos = [...(e.elegible ? [] : e.motivos)];
    const mismoCurso = activas.find((a) => a.cursoId === s.cursoId);
    if (mismoCurso) motivos.push(`Ya tienes ${mismoCurso.curso} en la sección ${mismoCurso.seccionId}`);
    const cruce = activas.find((a) => a.cursoId !== s.cursoId && seCruzan(a.horario, s.horario));
    if (cruce) motivos.push(`Se cruza con ${cruce.curso} (${cruce.horario}), que ya tienes`);
    if (Number(s.cuposDisponibles) <= 0) motivos.push("Sin cupos");
    if (motivos.length) excluidas.push({ seccionId: s.seccionId, curso: s.curso, motivos });
    else elegibles.push(s.seccionId);
  });
  if (!elegibles.length) {
    const motivos = [...new Set(excluidas.flatMap((x) => x.motivos))];
    const sinCupo = excluidas.every((x) => x.motivos.length === 1 && x.motivos[0] === "Sin cupos");
    return respuesta(sinCupo ? 409 : 422, { mensaje: sinCupo ? "Sección sin cupos" : "No cumples los requisitos de las secciones elegidas", motivos, excluidas });
  }
  const provisional = evals.some((e) => e.provisional);

  try {
    await sfn.send(new StartExecutionCommand({
      stateMachineArn: env.sagaArn,
      name: correlationId, // nombre único: Step Functions rechaza una segunda ejecución igual
      input: JSON.stringify({ correlationId, codigoEstudiante, seccionId: elegibles[0], secciones: elegibles, traceparent: trace, elegibilidadProvisional: provisional }),
    }));
  } catch (e) {
    if (e.name === "ExecutionAlreadyExists") {
      return respuesta(202, { correlationId, estado: "EN_PROCESO", duplicado: true, secciones: elegibles, excluidas, seguimiento: `/movil/matriculas/${correlationId}` });
    }
    throw e;
  }
  await publicar("MatriculaSolicitada", { codigoEstudiante, seccionId: elegibles[0], secciones: elegibles, excluidas, elegibilidadProvisional: provisional },
    { correlationId, trace, componente: "api-canal-movil" });
  return respuesta(202, {
    correlationId,
    estado: "EN_PROCESO",
    secciones: elegibles,
    excluidas,
    elegibilidad: { provisional, fuente: provisional ? "fallback" : "sistema-academico" },
    seguimiento: `/movil/matriculas/${correlationId}`,
  }, { "x-correlation-id": correlationId });
};

// ---------------------------------------------------------------------------
// SAGA: ReservarCupo / LiberarCupo (escritura condicional atómica por sección, D06)
// ---------------------------------------------------------------------------
export const reservaCommand = async (entrada) => {
  return entrada.accion === "liberar" ? liberar(entrada) : reservar(entrada);
};

const salidaReserva = (r) => ({
  reservaId: r.pk,
  venceEn: r.venceEn,
  curso: r.items.map((i) => i.curso).join(" + "),
  docente: r.items[0]?.docente ?? "",
  precio: r.monto,
  cuposRestantes: r.items.at(-1)?.cuposRestantes ?? null,
  items: r.items.map(({ seccionId, curso, precio, horario }) => ({ seccionId, curso, precio, horario })),
  rechazadas: r.rechazadas || [],
});

/** Reserva una sección: descuenta el cupo y crea el candado estudiante+sección en una transacción. */
async function reservarSeccion(correlationId, codigoEstudiante, seccionId, ahora) {
  try {
    await ddb.send(new TransactWriteCommand({
      TransactItems: [
        { Update: {
          TableName: env.tablaCupos, Key: { seccionId },
          UpdateExpression: "SET cuposDisponibles = cuposDisponibles - :uno, version = version + :uno, actualizadoEn = :t",
          ConditionExpression: "attribute_exists(seccionId) AND cuposDisponibles > :cero",
          ExpressionAttributeValues: { ":uno": 1, ":cero": 0, ":t": ahora },
        } },
        { Put: {
          TableName: env.tablaReservas,
          Item: { pk: candado(codigoEstudiante, seccionId), tipo: "CANDADO", correlationId, estado: "ACTIVA", creadoEn: ahora },
          ConditionExpression: "attribute_not_exists(pk) OR estado = :liberada",
          ExpressionAttributeValues: { ":liberada": "LIBERADA" },
        } },
      ],
    }));
    return "RESERVADO";
  } catch (e) {
    if (e.name !== "TransactionCanceledException") throw e;
    const [cupo, lock] = (e.CancellationReasons || []).map((r) => r.Code);
    if (lock === "ConditionalCheckFailed") {
      // Reintento del mismo paso: el candado ya es de esta solicitud, el cupo ya se descontó.
      const { Item } = await ddb.send(new GetCommand({ TableName: env.tablaReservas, Key: { pk: candado(codigoEstudiante, seccionId) } }));
      if (Item?.correlationId === correlationId && Item.estado === "ACTIVA") return "RESERVADO";
      return "DUPLICADA";
    }
    if (cupo === "ConditionalCheckFailed") return "SIN_CUPO";
    throw new ErrorNombrado("ErrorTransitorio", `Transacción cancelada: ${e.message}`);
  }
}

async function reservar({ correlationId, codigoEstudiante, seccionId, secciones, traceparent }) {
  const existente = await leerReserva(correlationId);
  if (existente?.items) return salidaReserva(existente); // reintento idempotente del paso

  const lista = secciones?.length ? secciones : [seccionId];
  const ahora = new Date();
  const t = ahora.toISOString();
  const venceEn = new Date(ahora.getTime() + env.minutosReserva * 60000).toISOString();
  const items = [];
  const rechazadas = [];
  for (const sid of lista) {
    const resultado = await reservarSeccion(correlationId, codigoEstudiante, sid, t);
    const datos = await datosSeccion(sid);
    if (resultado === "RESERVADO") items.push({ seccionId: sid, ...datos, estado: "RESERVADO" });
    else rechazadas.push({ seccionId: sid, curso: datos.curso, motivo: resultado === "SIN_CUPO" ? "Sin cupos" : "Ya tienes una reserva o matrícula en esta sección" });
  }
  if (!items.length) {
    const sinCupo = rechazadas.some((r) => r.motivo === "Sin cupos");
    throw new ErrorNombrado(sinCupo ? "SinCupo" : "ReservaDuplicada", rechazadas.map((r) => `${r.seccionId}: ${r.motivo}`).join("; "));
  }

  const monto = items.reduce((a, i) => a + Number(i.precio || 0), 0);
  const reserva = {
    pk: correlationId, tipo: "RESERVA", correlationId, codigoEstudiante, seccionId: items[0].seccionId,
    items, rechazadas, monto, estado: "RESERVADA", creadaEn: t, venceEn,
  };
  try {
    await ddb.send(new PutCommand({ TableName: env.tablaReservas, Item: reserva, ConditionExpression: "attribute_not_exists(pk)" }));
  } catch (e) {
    if (e.name !== "ConditionalCheckFailedException") throw e;
    return salidaReserva(await leerReserva(correlationId));
  }
  await publicar("ReservaCreada", {
    reservaId: correlationId, codigoEstudiante, seccionId: items[0].seccionId, secciones: items.map((i) => i.seccionId),
    venceEn, monto, rechazadas, cuposRestantes: items[0].cuposRestantes,
  }, { correlationId, trace: traceparent, componente: "reservas" });
  return salidaReserva(reserva);
}

async function datosSeccion(seccionId) {
  const { Item: c } = await ddb.send(new GetCommand({ TableName: env.tablaCupos, Key: { seccionId } }));
  if (!c) return { curso: seccionId, docente: "", horario: "", precio: 0, cuposRestantes: 0 };
  return { cursoId: c.cursoId ?? null, curso: c.curso, docente: c.docente, horario: c.horario, precio: Number(c.precio), cuposRestantes: c.cuposDisponibles };
}

/** Operaciones para devolver el cupo y soltar el candado de cada sección. */
const devolverCupos = (reserva, secciones, correlationId, t) => secciones.flatMap((sid) => [
  { Update: {
    TableName: env.tablaCupos, Key: { seccionId: sid },
    UpdateExpression: "SET cuposDisponibles = cuposDisponibles + :uno, version = version + :uno, actualizadoEn = :t",
    ExpressionAttributeValues: { ":uno": 1, ":t": t },
  } },
  { Update: {
    TableName: env.tablaReservas, Key: { pk: candado(reserva.codigoEstudiante, sid) },
    UpdateExpression: "SET estado = :l",
    ConditionExpression: "correlationId = :c",
    ExpressionAttributeValues: { ":l": "LIBERADA", ":c": correlationId },
  } },
]);

const itemsDe = (reserva) => reserva.items || [{ seccionId: reserva.seccionId, estado: "RESERVADO" }];

async function liberar({ correlationId, motivo = "ERROR_TECNICO", traceparent }) {
  const reserva = await leerReserva(correlationId);
  if (!reserva) return { liberada: false, motivo: "Reserva inexistente" };
  const estadoFinal = motivo === "PAGO_NO_RECIBIDO" ? "VENCIDA" : "LIBERADA";
  const t = ahoraIso();
  const items = itemsDe(reserva);
  const aLiberar = items.filter((i) => i.estado !== "LIBERADO").map((i) => i.seccionId);
  try {
    await ddb.send(new TransactWriteCommand({
      TransactItems: [
        { Update: {
          TableName: env.tablaReservas, Key: { pk: correlationId },
          UpdateExpression: `SET estado = :f, motivoLiberacion = :m, liberadaEn = :t${reserva.items ? ", #items = :items" : ""} REMOVE taskToken`,
          ConditionExpression: "estado IN (:r, :p)",
          ExpressionAttributeValues: {
            ":f": estadoFinal, ":m": motivo, ":t": t, ":r": "RESERVADA", ":p": "PAGADA",
            ...(reserva.items ? { ":items": items.map((i) => ({ ...i, estado: "LIBERADO" })) } : {}),
          },
          ...(reserva.items ? { ExpressionAttributeNames: { "#items": "items" } } : {}),
        } },
        ...devolverCupos(reserva, aLiberar, correlationId, t),
      ],
    }));
  } catch (e) {
    if (e.name === "TransactionCanceledException") return { liberada: false, idempotente: true, estado: reserva.estado };
    throw e;
  }
  await publicar("ReservaLiberada", {
    reservaId: correlationId, codigoEstudiante: reserva.codigoEstudiante, seccionId: reserva.seccionId, secciones: aLiberar, motivo,
  }, { correlationId, trace: traceparent, componente: "reservas" });
  return { liberada: true, estado: estadoFinal, secciones: aLiberar };
}

// ---------------------------------------------------------------------------
// SAGA: SolicitarBoleta (comando a Pagos en Azure) y EsperarPago (callback)
// ---------------------------------------------------------------------------
export const solicitarBoleta = async ({ correlationId, codigoEstudiante, seccionId, reserva, traceparent }) => {
  const items = reserva.items?.length ? reserva.items : [{ seccionId, curso: reserva.curso, precio: reserva.precio }];
  const concepto = items.length > 1
    ? `Matrícula 2027-1: ${items.length} cursos (${items.map((i) => i.seccionId).join(", ")})`
    : `Matrícula ${items[0].curso} (${items[0].seccionId})`;
  const boleta = await pagos("/api/boletas", {
    reservaId: correlationId, codigoEstudiante, seccionId: items[0].seccionId, concepto,
    detalle: items.map(({ seccionId: s, curso, precio }) => ({ seccionId: s, curso, precio: Number(precio) })),
    monto: reserva.precio, moneda: "PEN", correlationId, venceEn: reserva.venceEn,
  }, { idempotencyKey: correlationId, correlationId, traceparent });
  await ddb.send(new UpdateCommand({
    TableName: env.tablaReservas, Key: { pk: correlationId },
    UpdateExpression: "SET boletaId = :b, monto = :m",
    ExpressionAttributeValues: { ":b": boleta.boletaId, ":m": boleta.monto },
  }));
  return { boletaId: boleta.boletaId, monto: boleta.monto, moneda: boleta.moneda };
};

export const registrarEsperaPago = async ({ taskToken, correlationId, boletaId }) => {
  await ddb.send(new UpdateCommand({
    TableName: env.tablaReservas, Key: { pk: correlationId },
    UpdateExpression: "SET taskToken = :t, esperandoPagoDesde = :a",
    ConditionExpression: "estado = :r",
    ExpressionAttributeValues: { ":t": taskToken, ":a": ahoraIso(), ":r": "RESERVADA" },
  }));
  log("INFO", "SAGA esperando el evento de pago", { correlationId, boletaId });
  return { esperando: true };
};

// ---------------------------------------------------------------------------
// ConfirmarPago: consume PagoConfirmado / PagoRechazado (vienen de Azure por el Puente)
// ---------------------------------------------------------------------------
async function devolver(datosPago, motivo, correlationId, trace, { monto, referencia } = {}) {
  const parcial = monto != null && Number(monto) < Number(datosPago.monto);
  const r = await pagos("/api/devoluciones", { ...datosPago, motivo, ...(parcial ? { monto: Number(monto), referencia: referencia || "parcial" } : {}) }, {
    idempotencyKey: `dev-${datosPago.pagoId}${parcial ? `-${referencia || "parcial"}` : ""}`, correlationId, traceparent: trace,
  });
  await publicar("DevolucionSolicitada", {
    pagoId: datosPago.pagoId, boletaId: datosPago.boletaId, monto: parcial ? Number(monto) : datosPago.monto, motivo, parcial,
  }, { correlationId, trace, componente: "orquestador" });
  return r;
}

export const confirmarPago = async (eventoEb) => {
  const ce = eventoEb.detail;
  const tipo = eventoEb["detail-type"];
  const correlationId = ce.correlationid;
  const r = await unaSolaVez(`confirmarPago#${ce.id}`, () => procesarPago(tipo, ce));
  if (r.duplicado) {
    log("WARN", "Evento de pago repetido: se ignora (consumidor idempotente)", { eventoId: ce.id, tipo, correlationId });
    await publicar("EventoDuplicadoIgnorado", { eventoId: ce.id, tipoOriginal: tipo, consumidor: "ConfirmarPago" },
      { correlationId, trace: ce.traceparent, componente: "confirmar-pago" });
  }
  return r;
};

async function procesarPago(tipo, ce) {
  const d = ce.data;
  const correlationId = ce.correlationid;
  const reserva = await leerReserva(d.reservaId);

  if (tipo === "PagoRechazado") {
    if (reserva?.taskToken && reserva.estado === "RESERVADA") {
      await sfn.send(new SendTaskFailureCommand({ taskToken: reserva.taskToken, error: "PagoRechazado", cause: d.motivo ?? "Rechazado por la pasarela" }));
    }
    return { accion: "saga-notificada-rechazo" };
  }

  if (!reserva) {
    await devolver(d, "RESERVA_INEXISTENTE", correlationId, ce.traceparent);
    return { accion: "devolucion" };
  }

  try {
    await ddb.send(new UpdateCommand({
      TableName: env.tablaReservas, Key: { pk: d.reservaId },
      UpdateExpression: "SET estado = :p, pagoId = :id, pagadaEn = :t",
      ConditionExpression: "estado = :r AND attribute_exists(taskToken)",
      ExpressionAttributeValues: { ":p": "PAGADA", ":id": d.pagoId, ":t": ahoraIso(), ":r": "RESERVADA" },
    }));
  } catch (e) {
    if (e.name !== "ConditionalCheckFailedException") throw e;
    const actual = await leerReserva(d.reservaId);
    if (actual.estado === "RESERVADA" && !actual.taskToken) {
      // El evento llegó antes de que la SAGA guardara su token: se reintenta.
      throw new ErrorNombrado("ErrorTransitorio", "La SAGA aún no registra la espera del pago");
    }
    if (actual.pagoId === d.pagoId) return { accion: "ya-aplicado" };
    // Otro pago para la misma reserva, o un pago que llegó con la reserva vencida.
    const motivo = ["VENCIDA", "LIBERADA"].includes(actual.estado) ? "PAGO_FUERA_DE_PLAZO" : "PAGO_DUPLICADO";
    await devolver(d, motivo, correlationId, ce.traceparent);
    return { accion: "devolucion", motivo };
  }

  try {
    await sfn.send(new SendTaskSuccessCommand({
      taskToken: reserva.taskToken,
      output: JSON.stringify({ pagoId: d.pagoId, boletaId: d.boletaId, monto: d.monto, moneda: d.moneda }),
    }));
  } catch (e) {
    if (["TaskTimedOut", "TaskDoesNotExist", "InvalidToken"].includes(e.name)) {
      await devolver(d, "PAGO_FUERA_DE_PLAZO", correlationId, ce.traceparent);
      return { accion: "devolucion", motivo: "PAGO_FUERA_DE_PLAZO" };
    }
    throw e;
  }
  return { accion: "saga-reanudada" };
}

// ---------------------------------------------------------------------------
// SAGA: RegistrarMatricula (Sistema Académico, una sección a la vez) y compensación
// - Todas rechazadas -> MatriculaRechazada: la SAGA devuelve el pago completo y libera todo.
// - Algunas rechazadas -> matrícula parcial: devolución parcial y se liberan solo esas secciones.
// ---------------------------------------------------------------------------
export const registrarMatricula = async ({ correlationId, codigoEstudiante, seccionId, pago, traceparent }) => {
  const reserva = await leerReserva(correlationId);
  const items = reserva ? itemsDe(reserva).map((i) => ({ ...i })) : [{ seccionId, estado: "RESERVADO" }];
  for (const item of items) {
    if (item.estado !== "RESERVADO" && item.estado !== "MATRICULADO") continue;
    try {
      const r = await sistemaAcademico("registrarMatricula", {
        // Clave por sección: un reintento del paso no registra dos veces la misma sección.
        reservaId: items.length > 1 ? `${correlationId}#${item.seccionId}` : correlationId,
        codigoEstudiante, seccionId: item.seccionId, pagoId: pago.pagoId,
      });
      Object.assign(item, { estado: "MATRICULADO", matriculaId: r.data.matriculaId });
    } catch (e) {
      if (e.name !== "RechazoSistemaAcademico") throw new ErrorNombrado("ErrorTransitorio", `Sistema Académico no disponible: ${e.message}`);
      Object.assign(item, { estado: "RECHAZADO", motivo: e.message });
    }
  }
  const ok = items.filter((i) => i.estado === "MATRICULADO");
  const rechazados = items.filter((i) => i.estado === "RECHAZADO");
  if (!ok.length) throw new ErrorNombrado("MatriculaRechazada", rechazados.map((i) => `${i.seccionId}: ${i.motivo}`).join("; ") || "Matrícula rechazada");

  // La devolución parcial va antes de liberar: si algo falla, el reintento del paso la repite
  // (es idempotente en Azure) y las secciones siguen marcadas como pendientes de liberar.
  if (rechazados.length) {
    const montoRechazado = rechazados.reduce((a, i) => a + Number(i.precio || 0), 0);
    await devolver({ ...pago, reservaId: correlationId }, "MATRICULA_PARCIAL", correlationId, traceparent,
      { monto: montoRechazado, referencia: "parcial" });
    log("WARN", "Matrícula parcial: secciones rechazadas por el Sistema Académico", { correlationId, rechazadas: rechazados.map((i) => i.seccionId) });
  }

  const t = ahoraIso();
  const conItems = !!reserva?.items;
  await ddb.send(new TransactWriteCommand({
    TransactItems: [
      { Update: {
        TableName: env.tablaReservas, Key: { pk: correlationId },
        UpdateExpression: `SET estado = :m, matriculaId = :id, matriculadaEn = :t${conItems ? ", #items = :items" : ""} REMOVE taskToken`,
        ExpressionAttributeValues: {
          ":m": "MATRICULADA", ":id": ok[0].matriculaId, ":t": t,
          ...(conItems ? { ":items": items.map((i) => (i.estado === "RECHAZADO" ? { ...i, estado: "LIBERADO" } : i)) } : {}),
        },
        ...(conItems ? { ExpressionAttributeNames: { "#items": "items" } } : {}),
      } },
      ...devolverCupos(reserva || { codigoEstudiante }, rechazados.map((i) => i.seccionId), correlationId, t),
    ],
  }));

  return {
    matriculaId: ok[0].matriculaId,
    matriculas: ok.map((i) => ({ seccionId: i.seccionId, curso: i.curso ?? null, matriculaId: i.matriculaId })),
    rechazadas: rechazados.map((i) => ({ seccionId: i.seccionId, curso: i.curso ?? null, motivo: i.motivo })),
  };
};

export const solicitarDevolucion = async ({ correlationId, pago, traceparent, error }) => {
  const causa = error?.Cause ? safeJson(error.Cause)?.errorMessage ?? error.Cause : "Matrícula no registrada";
  await devolver({ ...pago, reservaId: correlationId }, "MATRICULA_RECHAZADA", correlationId, traceparent);
  return { devolucionSolicitada: true, causa };
};

function safeJson(t) {
  try { return JSON.parse(t); } catch { return null; }
}
