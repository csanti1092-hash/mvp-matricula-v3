// Medio de pago: nunca se guarda el número completo ni el CVV, y no se envían nulos a Table Storage.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { medioPago, vistaBoleta } = require("../src/lib/comun");

test("tarjeta: solo marca y últimos 4", () => {
  const m = medioPago({ tipo: "tarjeta", numero: "4111 1111 1111 1111", marca: "Visa", cvv: "123" });
  assert.deepEqual(m, { medioTipo: "TARJETA", medioMarca: "Visa", medioUltimos4: "1111" });
  assert.ok(!JSON.stringify(m).includes("4111111111111111"));
});

test("yape sin marca y tipo desconocido como tarjeta, sin nulos", () => {
  assert.deepEqual(medioPago({ tipo: "YAPE", ultimos4: "987654321" }), { medioTipo: "YAPE", medioUltimos4: "4321" });
  assert.deepEqual(medioPago({ tipo: "bitcoin" }), { medioTipo: "TARJETA" });
  assert.deepEqual(medioPago(), { medioTipo: "TARJETA" });
});

test("vista de boleta expone el medio de pago", () => {
  const v = vistaBoleta({ partitionKey: "BOL-1", estado: "PAGADA", monto: 840, medioTipo: "TARJETA", medioMarca: "Visa", medioUltimos4: "1111" });
  assert.deepEqual(v.medioPago, { tipo: "TARJETA", marca: "Visa", ultimos4: "1111" });
});

// v4: boleta de varios cursos y devolución parcial.
const { detalleBoleta, montoDevolucion } = require("../src/lib/comun");

test("detalle de la boleta: solo sección, curso y precio, y se lee de vuelta en la vista", () => {
  const d = detalleBoleta([{ seccionId: "BDD-201-A", curso: "Bases de Datos", precio: "840", extra: "x" }, { seccionId: "ADM-110-H", curso: "Gestión", precio: 570 }]);
  assert.deepEqual(d[0], { seccionId: "BDD-201-A", curso: "Bases de Datos", precio: 840 });
  assert.equal(vistaBoleta({ partitionKey: "BOL-1", detalle: JSON.stringify(d) }).detalle.length, 2);
  assert.deepEqual(detalleBoleta("no-es-lista"), []);
});

test("monto de devolución: total por defecto, parcial válido, fuera de rango rechazado", () => {
  assert.equal(montoDevolucion(undefined, 1410), 1410);
  assert.equal(montoDevolucion(570, 1410), 570);
  assert.equal(montoDevolucion(0, 1410), null);
  assert.equal(montoDevolucion(2000, 1410), null);
});
