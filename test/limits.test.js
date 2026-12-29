import assert from 'node:assert/strict';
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

test('cuerpo de más de 100 KB responde 413 y el servidor sigue operativo', async () => {
  for (const size of [100 * 1024, 20 * 1024 * 1024]) {
    assert.equal((await call('POST', '/campaigns', { ...base, campaignName: 'a'.repeat(size) })).status, 413);
  }
  assert.deepEqual((await call('GET', '/campaigns')).body, []);
  assert.equal((await call('POST', '/campaigns', base)).status, 201);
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
