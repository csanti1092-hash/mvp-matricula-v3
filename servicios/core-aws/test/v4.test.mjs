// Pruebas de la v4: varios cursos con una sola boleta (matrícula parcial), horarios con cruce y login con Cognito.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mockClient } from "aws-sdk-client-mock";
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, TransactWriteCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";

Object.assign(process.env, {
  TABLA_CUPOS: "cupos", TABLA_RESERVAS: "reservas", TABLA_VISTA_OFERTA: "vista", TABLA_IDEMPOTENCIA: "idem",
  TABLA_TRAZABILIDAD: "traza", TABLA_ESTADO_CIRCUITO: "circuito", TABLA_MOCKS: "mocks", BUS_EVENTOS: "bus",
  SAGA_ARN: "arn:aws:states:us-east-1:111111111111:stateMachine:saga", PAGOS_URL: "https://pagos.test",
  SECRETO_PAGOS_ARN: "sec-pagos", SECRETO_EVENTOS_ARN: "sec-eventos", AWS_REGION: "us-east-1", FN_ADAPTADOR: "adaptador",
});

const ddb = mockClient(DynamoDBDocumentClient);
const eb = mockClient(EventBridgeClient);
const sfn = mockClient(SFNClient);
const lam = mockClient(LambdaClient);
const sm = mockClient(SecretsManagerClient);

const { reservaCommand, registrarMatricula, iniciarMatricula, solicitarBoleta } = await import("../src/handlers/matricula.mjs");
const { parsearHorario, seCruzan, crucesEntre } = await import("../src/lib/horario.mjs");
const { identidad, codigoAutorizado, exigirGrupo } = await import("../src/lib/auth.mjs");

const SECC = {
  "BDD-201-A": { seccionId: "BDD-201-A", cursoId: "BDD-201", curso: "Bases de Datos", horario: "Mar y Jue 19:00-22:00", precio: 840, cuposDisponibles: 10, prerrequisitos: [] },
  "ADM-110-H": { seccionId: "ADM-110-H", cursoId: "ADM-110", curso: "Gestión de Proyectos", horario: "Mié 07:00-10:00", precio: 570, cuposDisponibles: 5, prerrequisitos: [] },
  "MAT-150-A": { seccionId: "MAT-150-A", cursoId: "MAT-150", curso: "Estadística Aplicada", horario: "Sáb 14:00-18:00", precio: 570, cuposDisponibles: 0, prerrequisitos: [] },
  "CLD-320-A": { seccionId: "CLD-320-A", cursoId: "CLD-320", curso: "Computación en la Nube", horario: "Jue 20:00-23:00", precio: 840, cuposDisponibles: 9, prerrequisitos: [] },
  "ISW-301-A": { seccionId: "ISW-301-A", cursoId: "ISW-301", curso: "Arquitectura de Software", horario: "Lun y Mié 19:00-22:00", precio: 840, cuposDisponibles: 9, prerrequisitos: ["ISW-201"] },
};
const eventos = () => eb.commandCalls(PutEventsCommand).flatMap((c) => c.args[0].input.Entries.map((e) => ({ tipo: e.DetailType, data: JSON.parse(e.Detail).data })));
const adaptador = (fn) => lam.on(InvokeCommand).callsFake((input) => {
  const p = JSON.parse(Buffer.from(input.Payload).toString());
  return { Payload: Buffer.from(JSON.stringify(fn(p))) };
});
const estudianteOk = { ok: true, data: { codigoEstudiante: "20231001", nombre: "Ana", activo: true, deudaVencida: false, cursosAprobados: ["ISW-201"] } };

beforeEach(() => {
  ddb.reset(); eb.reset(); sfn.reset(); lam.reset(); sm.reset();
  delete process.env.AUTH_HABILITADA;
  eb.on(PutEventsCommand).resolves({ FailedEntryCount: 0, Entries: [] });
  sm.on(GetSecretValueCommand).resolves({ SecretString: "llave" });
  ddb.on(GetCommand, { TableName: "vista" }).callsFake((i) => ({ Item: SECC[i.Key.seccionId] }));
  ddb.on(GetCommand, { TableName: "cupos" }).callsFake((i) => ({ Item: SECC[i.Key.seccionId] }));
  ddb.on(QueryCommand).resolves({ Items: [] });
  sfn.on(StartExecutionCommand).resolves({});
});

// ----------------------------------------------------------------- horarios
test("parsearHorario entiende días con y sin tilde y el rango de horas", () => {
  assert.deepEqual(parsearHorario("Lun y Mié 19:00-22:00"), [{ dia: 1, ini: 1140, fin: 1320 }, { dia: 3, ini: 1140, fin: 1320 }]);
  assert.deepEqual(parsearHorario("Sab 08:00-13:00").map((x) => x.dia), [6]);
});

test("seCruzan: mismo día con horas solapadas sí; horas contiguas o días distintos no", () => {
  assert.equal(seCruzan("Mar y Jue 19:00-22:00", "Jue 20:00-23:00"), true);
  assert.equal(seCruzan("Mar y Jue 19:00-22:00", "Jue 22:00-23:00"), false);
  assert.equal(seCruzan("Lun 19:00-22:00", "Mar 19:00-22:00"), false);
  assert.equal(crucesEntre([SECC["BDD-201-A"], SECC["ADM-110-H"], SECC["CLD-320-A"]]).length, 1);
});

// ---------------------------------------------------------------- reservas
test("ReservarCupo con varios cursos: reserva los que tienen cupo y suma una sola boleta", async () => {
  const sinCupo = new Error("x"); sinCupo.name = "TransactionCanceledException"; sinCupo.CancellationReasons = [{ Code: "ConditionalCheckFailed" }, { Code: "None" }];
  ddb.on(GetCommand, { TableName: "reservas" }).resolves({});
  ddb.on(TransactWriteCommand).callsFake((i) => {
    if (i.TransactItems[0].Update.Key.seccionId === "MAT-150-A") throw sinCupo;
    return {};
  });
  ddb.on(PutCommand).resolves({});
  const r = await reservaCommand({ accion: "reservar", correlationId: "c-v4", codigoEstudiante: "20231001", seccionId: "BDD-201-A", secciones: ["BDD-201-A", "ADM-110-H", "MAT-150-A"] });
  assert.equal(r.precio, 840 + 570);
  assert.deepEqual(r.items.map((i) => i.seccionId), ["BDD-201-A", "ADM-110-H"]);
  assert.deepEqual(r.rechazadas.map((i) => [i.seccionId, i.motivo]), [["MAT-150-A", "Sin cupos"]]);
  const guardada = ddb.commandCalls(PutCommand)[0].args[0].input.Item;
  assert.equal(guardada.monto, 1410);
  const ev = eventos().find((e) => e.tipo === "ReservaCreada");
  assert.deepEqual(ev.data.secciones, ["BDD-201-A", "ADM-110-H"]);
});

test("ReservarCupo: si ninguna sección tiene cupo, la SAGA recibe SinCupo", async () => {
  const sinCupo = new Error("x"); sinCupo.name = "TransactionCanceledException"; sinCupo.CancellationReasons = [{ Code: "ConditionalCheckFailed" }, { Code: "None" }];
  ddb.on(GetCommand, { TableName: "reservas" }).resolves({});
  ddb.on(TransactWriteCommand).rejects(sinCupo);
  await assert.rejects(reservaCommand({ accion: "reservar", correlationId: "c-0", codigoEstudiante: "20231001", secciones: ["MAT-150-A"] }), (e) => e.name === "SinCupo");
});

test("ReservarCupo es idempotente: un reintento devuelve la reserva ya guardada", async () => {
  ddb.on(GetCommand, { TableName: "reservas" }).resolves({ Item: { pk: "c-r", venceEn: "x", monto: 840, items: [{ seccionId: "BDD-201-A", curso: "Bases de Datos", precio: 840 }], rechazadas: [] } });
  const r = await reservaCommand({ accion: "reservar", correlationId: "c-r", codigoEstudiante: "20231001", secciones: ["BDD-201-A"] });
  assert.equal(r.precio, 840);
  assert.equal(ddb.commandCalls(TransactWriteCommand).length, 0);
});

test("SolicitarBoleta envía a Azure el detalle de los cursos y el monto total", async () => {
  let cuerpo;
  globalThis.fetch = async (url, op) => { cuerpo = JSON.parse(op.body); return new Response(JSON.stringify({ boletaId: "BOL-1", monto: 1410, moneda: "PEN" }), { status: 201 }); };
  ddb.on(UpdateCommand).resolves({});
  await solicitarBoleta({ correlationId: "c-b", codigoEstudiante: "20231001", seccionId: "BDD-201-A",
    reserva: { precio: 1410, venceEn: "x", items: [{ seccionId: "BDD-201-A", curso: "Bases de Datos", precio: 840 }, { seccionId: "ADM-110-H", curso: "Gestión", precio: 570 }] } });
  assert.equal(cuerpo.monto, 1410);
  assert.equal(cuerpo.detalle.length, 2);
  assert.match(cuerpo.concepto, /2 cursos/);
});

// ------------------------------------------------------------- registro
test("RegistrarMatricula parcial: devuelve solo lo rechazado y libera esa sección", async () => {
  const llamadas = [];
  globalThis.fetch = async (url, op) => { llamadas.push({ url, cuerpo: JSON.parse(op.body), clave: op.headers["idempotency-key"] }); return new Response("{}", { status: 201 }); };
  ddb.on(GetCommand, { TableName: "reservas" }).resolves({ Item: {
    pk: "c-p", codigoEstudiante: "20231001", estado: "PAGADA",
    items: [{ seccionId: "BDD-201-A", curso: "Bases de Datos", precio: 840, estado: "RESERVADO" }, { seccionId: "ADM-110-H", curso: "Gestión", precio: 570, estado: "RESERVADO" }],
  } });
  ddb.on(TransactWriteCommand).resolves({});
  adaptador((p) => (p.seccionId === "ADM-110-H"
    ? { ok: false, error: "RechazoSistemaAcademico", mensaje: "Cruce de horario detectado" }
    : { ok: true, data: { matriculaId: "MAT-1" } }));
  const r = await registrarMatricula({ correlationId: "c-p", codigoEstudiante: "20231001", seccionId: "BDD-201-A", pago: { pagoId: "PAG-1", boletaId: "BOL-1", monto: 1410 } });
  assert.deepEqual(r.matriculas.map((m) => m.seccionId), ["BDD-201-A"]);
  assert.deepEqual(r.rechazadas.map((m) => m.seccionId), ["ADM-110-H"]);
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].cuerpo.monto, 570);
  assert.equal(llamadas[0].clave, "dev-PAG-1-parcial");
  const tx = ddb.commandCalls(TransactWriteCommand)[0].args[0].input.TransactItems;
  assert.equal(tx.length, 3); // reserva + cupo y candado de la sección rechazada
  assert.equal(tx[1].Update.Key.seccionId, "ADM-110-H");
  assert.ok(eventos().some((e) => e.tipo === "DevolucionSolicitada" && e.data.parcial === true));
});

test("RegistrarMatricula: si se rechazan todas, lanza MatriculaRechazada (compensación completa)", async () => {
  ddb.on(GetCommand, { TableName: "reservas" }).resolves({ Item: { pk: "c-t", codigoEstudiante: "1", items: [{ seccionId: "BDD-201-A", precio: 840, estado: "RESERVADO" }] } });
  adaptador(() => ({ ok: false, error: "RechazoSistemaAcademico", mensaje: "Rechazada" }));
  await assert.rejects(registrarMatricula({ correlationId: "c-t", codigoEstudiante: "1", seccionId: "BDD-201-A", pago: { pagoId: "P", boletaId: "B", monto: 840 } }),
    (e) => e.name === "MatriculaRechazada");
});

// --------------------------------------------------------- inicio (API)
const api = (cuerpo, claims) => ({
  headers: { "idempotency-key": "clave-de-prueba-123" },
  body: JSON.stringify(cuerpo),
  requestContext: claims ? { authorizer: { jwt: { claims } } } : {},
});

test("POST /movil/matriculas con varios cursos inicia una sola SAGA con todas las secciones", async () => {
  adaptador(() => estudianteOk);
  const r = await iniciarMatricula(api({ codigoEstudiante: "20231001", secciones: ["BDD-201-A", "ADM-110-H"] }));
  assert.equal(r.statusCode, 202);
  const input = JSON.parse(sfn.commandCalls(StartExecutionCommand)[0].args[0].input.input);
  assert.deepEqual(input.secciones, ["BDD-201-A", "ADM-110-H"]);
  assert.equal(lam.commandCalls(InvokeCommand).length, 1); // una sola consulta del estudiante
});

test("POST /movil/matriculas rechaza un carrito con cruce de horario", async () => {
  adaptador(() => estudianteOk);
  const r = await iniciarMatricula(api({ codigoEstudiante: "20231001", secciones: ["BDD-201-A", "CLD-320-A"] }));
  assert.equal(r.statusCode, 422);
  assert.match(JSON.parse(r.body).cruces[0].detalle, /Bases de Datos/);
  assert.equal(sfn.commandCalls(StartExecutionCommand).length, 0);
});

test("Matrícula parcial al iniciar: excluye la sección sin cupo o cruzada con lo ya matriculado", async () => {
  adaptador(() => estudianteOk);
  ddb.on(QueryCommand).resolves({ Items: [{ correlationId: "otra", estado: "MATRICULADA", seccionesMatriculadas: ["BDD-201-A"] }] });
  const r = await iniciarMatricula(api({ codigoEstudiante: "20231001", secciones: ["CLD-320-A", "ADM-110-H", "MAT-150-A"] }));
  const b = JSON.parse(r.body);
  assert.equal(r.statusCode, 202);
  assert.deepEqual(b.secciones, ["ADM-110-H"]);
  assert.deepEqual(b.excluidas.map((x) => x.seccionId).sort(), ["CLD-320-A", "MAT-150-A"]);
  assert.match(b.excluidas.find((x) => x.seccionId === "CLD-320-A").motivos[0], /Se cruza con Bases de Datos/);
});

// ------------------------------------------------------------------ login
test("identidad lee usuario y grupos de Cognito (formato de HTTP API)", () => {
  const id = identidad({ requestContext: { authorizer: { jwt: { claims: { "cognito:username": "20231001", "cognito:groups": "[estudiantes]", name: "Ana" } } } } });
  assert.deepEqual(id, { usuario: "20231001", nombre: "Ana", grupos: ["estudiantes"] });
});

test("Con login, un estudiante solo opera con su propio código", async () => {
  process.env.AUTH_HABILITADA = "true";
  const est = { "cognito:username": "20231001", "cognito:groups": "[estudiantes]" };
  assert.equal(codigoAutorizado(api({}, est), "20231001").codigo, "20231001");
  assert.equal(codigoAutorizado(api({}, est), undefined).codigo, "20231001");
  assert.equal(codigoAutorizado(api({}, est), "20231002").error.statusCode, 403);
  assert.equal(codigoAutorizado(api({}, { "cognito:username": "operador", "cognito:groups": "[operaciones]" }), "20231002").codigo, "20231002");
  assert.equal(exigirGrupo(api({}, est), []).statusCode, 403);
  assert.equal(exigirGrupo(api({}), []).statusCode, 401);
  const r = await iniciarMatricula(api({ codigoEstudiante: "20231002", secciones: ["BDD-201-A"] }, est));
  assert.equal(r.statusCode, 403);
});
