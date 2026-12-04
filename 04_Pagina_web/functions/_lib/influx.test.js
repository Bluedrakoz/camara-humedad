import { test } from "node:test";
import assert from "node:assert/strict";
import { parsearCsvFlux } from "./influx.js";

// Respuesta de /api/v2/query con dialect {header: true, annotations: []}: 2 tablas separadas por una línea vacía.
const CSV =
  ",result,table,_time,humedad,temperatura,modo\r\n" +
  ",_result,0,2026-11-30T03:00:05Z,52.31,23.02,AUTO\r\n" +
  ",_result,0,2026-11-30T03:00:15Z,52.35,22.99,AUTO\r\n" +
  "\r\n" +
  ",result,table,_time,humedad,temperatura,modo\r\n" +
  ",_result,1,2026-11-30T03:00:25Z,52.63,,AUTO\r\n";

test("parsearCsvFlux junta las tablas y convierte números", () => {
  const filas = parsearCsvFlux(CSV);
  assert.equal(filas.length, 3);
  assert.equal(filas[0]._time, "2026-11-30T03:00:05Z");
  assert.equal(filas[0].humedad, 52.31);
  assert.equal(filas[1].temperatura, 22.99);
  assert.equal(filas[2].temperatura, null);
  assert.equal(filas[2].modo, "AUTO");
});

test("parsearCsvFlux con respuesta vacía da lista vacía", () => {
  assert.deepEqual(parsearCsvFlux(""), []);
  assert.deepEqual(parsearCsvFlux("\r\n"), []);
});
