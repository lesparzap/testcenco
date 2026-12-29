import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { base, useServer } from './support/server.js';

const server = useServer();
const { call } = server;

test('escribir sin Content-Type JSON responde 415 y no guarda', async () => {
  await call('POST', '/campaigns', base);
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx']) {
    assert.equal((await call('POST', '/campaigns', base, type)).status, 415, type);
    assert.equal((await call('PUT', '/campaigns/1', { ...base, amount: 1 }, type)).status, 415, type);
    assert.equal((await call('PATCH', '/campaigns/1', { amount: 1 }, type)).status, 415, type);
  }
  assert.deepEqual((await call('GET', '/campaigns')).body, [{ campaignId: 1, ...base }]);
});

test('acepta Content-Type JSON con charset', async () => {
  assert.equal((await call('POST', '/campaigns', base, 'Application/JSON; charset=utf-8')).status, 201);
});

test('acepta un cuerpo de exactamente 100 KB y rechaza uno con un byte más', async () => {
  const LIMIT = 100 * 1024;
  const overhead = Buffer.byteLength(JSON.stringify({ ...base, campaignName: '' }));
  const bodyOf = (bytes) => ({ ...base, campaignName: 'a'.repeat(bytes - overhead) });
  assert.equal((await call('POST', '/campaigns', bodyOf(LIMIT))).status, 201);
  assert.equal((await call('POST', '/campaigns', bodyOf(LIMIT + 1))).status, 413);
  assert.equal((await call('GET', '/campaigns')).headers.get('x-total-count'), '1');
});

// Se repite porque responder antes de recibir todo el cuerpo corta la conexión solo algunas veces.
test('los cuerpos grandes siempre reciben 413 y el servidor sigue operativo', async () => {
  for (const megabytes of [...Array(25).fill(1), 20, 20, 20]) {
    const campaignName = 'a'.repeat(megabytes * 1024 * 1024);
    assert.equal((await call('POST', '/campaigns', { ...base, campaignName })).status, 413);
  }
  assert.deepEqual((await call('GET', '/campaigns')).body, []);
  assert.equal((await call('POST', '/campaigns', base)).status, 201);
});

test('un error interno responde 500 sin exponer detalles y queda en el log', async () => {
  const db = new DatabaseSync(server.dbFile);
  db.exec('DROP TABLE campaigns');
  db.close();
  server.expectedStderr = /no such table: campaigns/;
  const r = await call('GET', '/campaigns');
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { error: 'Error interno' });
});

test('no acepta conexiones desde la red', async (t) => {
  const address = Object.values(networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address;
  if (!address) return t.skip('el equipo no tiene una interfaz de red externa');
  const connected = await new Promise((resolve) => {
    const socket = connect({ host: address, port: server.port, timeout: 1000 });
    const finish = (result) => { socket.destroy(); resolve(result); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
  assert.equal(connected, false);
});

test('espera un bloqueo breve de la base', async () => {
  await call('POST', '/campaigns', base);
  const db = new DatabaseSync(server.dbFile);
  db.exec('BEGIN IMMEDIATE');
  setTimeout(() => db.exec('ROLLBACK'), 300);
  assert.equal((await call('PATCH', '/campaigns/1', { amount: 5 })).status, 200);
  db.close();
});

test('un bloqueo prolongado responde 503 con Retry-After', async () => {
  await call('POST', '/campaigns', base);
  const db = new DatabaseSync(server.dbFile);
  db.exec('BEGIN IMMEDIATE');
  const r = await call('PATCH', '/campaigns/1', { amount: 5 });
  db.exec('ROLLBACK');
  db.close();
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('retry-after'), '1');
  assert.equal((await call('PATCH', '/campaigns/1', { amount: 5 })).status, 200);
});
