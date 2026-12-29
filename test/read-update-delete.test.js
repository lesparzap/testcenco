import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { base, useServer } from './support/server.js';

const server = useServer();
const { call } = server;

test('GET filtra por status y sellerId', async () => {
  await call('POST', '/campaigns', base);
  await call('POST', '/campaigns', { ...base, status: 'PAUSED' });
  await call('POST', '/campaigns', { ...base, sellerId: 8 });
  const ids = async (q) => (await call('GET', '/campaigns' + q)).body.map((c) => c.campaignId);
  assert.deepEqual(await ids(''), [1, 2, 3]);
  assert.deepEqual(await ids('?status=ACTIVE'), [1, 3]);
  assert.deepEqual(await ids('?sellerId=7'), [1, 2]);
  assert.deepEqual(await ids('?status=ACTIVE&sellerId=7'), [1]);
  assert.deepEqual(await ids('?sellerId=abc'), []);
});

test('GET pagina con limit y offset e informa el total', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/campaigns', { ...base, status: i < 4 ? 'ACTIVE' : 'PAUSED' });
  const page = async (q) => {
    const r = await call('GET', '/campaigns' + q);
    return [r.body.map((c) => c.campaignId), r.headers.get('x-total-count')];
  };
  assert.deepEqual(await page(''), [[1, 2, 3, 4, 5], '5']);
  assert.deepEqual(await page('?limit=2'), [[1, 2], '5']);
  assert.deepEqual(await page('?limit=2&offset=4'), [[5], '5']);
  assert.deepEqual(await page('?limit=1&status=ACTIVE'), [[1], '4']);
  assert.deepEqual(await page('?offset=99'), [[], '5']);
});

test('GET devuelve 50 campañas por defecto y 200 como máximo', async () => {
  const db = new DatabaseSync(server.dbFile);
  const insert = db.prepare("INSERT INTO campaigns VALUES (NULL, 'c', 1, 1, 'CLP', 'ACTIVE', '2027-01-01 00:00:00', '2027-02-01 00:00:00')");
  db.exec('BEGIN');
  for (let i = 0; i < 201; i++) insert.run();
  db.exec('COMMIT');
  db.close();
  assert.equal((await call('GET', '/campaigns')).body.length, 50);
  assert.equal((await call('GET', '/campaigns?limit=200')).body.length, 200);
});

for (const q of ['limit=0', 'limit=201', 'limit=abc', 'limit=', 'limit=1.5', 'offset=-1', 'offset=abc']) test(`GET rechaza ${q} con 400`, async () => {
  const r = await call('GET', `/campaigns?${q}`);
  assert.equal(r.status, 400);
  assert.ok(r.body.details[q.split('=')[0]]);
});

test('PUT reemplaza y exige todos los campos', async () => {
  await call('POST', '/campaigns', base);
  const next = { ...base, campaignName: 'Verano', amount: 0 };
  const r = await call('PUT', '/campaigns/1', next);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { campaignId: 1, ...next });
  assert.deepEqual((await call('GET', '/campaigns/1')).body, r.body);
  assert.equal((await call('PUT', '/campaigns/1', { campaignName: 'x' })).status, 400);
  assert.equal((await call('PUT', '/campaigns/1', { ...r.body, campaignId: 2 })).status, 400);
  assert.equal((await call('PUT', '/campaigns/1', r.body)).status, 200);
});

test('PATCH cambia solo lo enviado y valida el resultado', async () => {
  await call('POST', '/campaigns', base);
  const r = await call('PATCH', '/campaigns/1', { status: 'PAUSED' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { campaignId: 1, ...base, status: 'PAUSED' });
  assert.equal((await call('PATCH', '/campaigns/1', { endingAt: '2026-01-01 00:00:00' })).status, 400);
  assert.equal((await call('PATCH', '/campaigns/1', { campaignId: 9 })).status, 400);
  assert.deepEqual((await call('GET', '/campaigns/1')).body, r.body);
});

test('DELETE elimina y no reutiliza el id', async () => {
  await call('POST', '/campaigns', base);
  const r = await call('DELETE', '/campaigns/1');
  assert.equal(r.status, 204); assert.equal(r.body, null);
  assert.equal((await call('GET', '/campaigns/1')).status, 404);
  assert.equal((await call('POST', '/campaigns', base)).body.campaignId, 2);
});

test('404 en id inexistente y rutas desconocidas', async () => {
  for (const [m, b] of [['GET'], ['PUT', base], ['PATCH', { amount: 1 }], ['DELETE']]) assert.equal((await call(m, '/campaigns/99', b)).status, 404, m);
  for (const p of ['/', '/otra', '/campaigns/abc', '//']) assert.equal((await call('GET', p)).status, 404, p);
});

test('405 con Allow en método no soportado', async () => {
  const r = await call('DELETE', '/campaigns');
  assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'GET, POST');
  assert.equal((await call('POST', '/campaigns/1', base)).headers.get('allow'), 'GET, PUT, PATCH, DELETE');
});

test('los datos persisten al reiniciar', async () => {
  await call('POST', '/campaigns', base);
  await server.restart();
  assert.deepEqual((await call('GET', '/campaigns/1')).body, { campaignId: 1, ...base });
});
