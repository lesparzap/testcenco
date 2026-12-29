import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PROJECT, base, useServer } from './support/server.js';

const { call } = useServer();

test('campagna.json usa CLP y se crea tal cual', async () => {
  const sample = JSON.parse(readFileSync(join(PROJECT, 'campagna.json'), 'utf8'));
  assert.equal(sample.moneda, 'CLP');
  const r = await call('POST', '/campaigns', sample);
  assert.equal(r.status, 201);
  assert.deepEqual(r.body, sample);
  assert.equal(r.headers.get('location'), '/campaigns/1009');
  assert.deepEqual((await call('GET', '/campaigns/1009')).body, sample);
});

test('POST genera campaignId y createdAt si faltan', async () => {
  const { createdAt, ...rest } = base;
  const r = await call('POST', '/campaigns', { ...rest, endingAt: '2099-01-01 00:00:00' });
  assert.equal(r.status, 201);
  assert.equal(r.body.campaignId, 1);
  assert.match(r.body.createdAt, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.ok(Math.abs(new Date(r.body.createdAt) - Date.now()) < 5000, 'hora local actual');
});

test('POST con campaignId repetido responde 409', async () => {
  await call('POST', '/campaigns', { ...base, campaignId: 5 });
  assert.equal((await call('POST', '/campaigns', { ...base, campaignId: 5 })).status, 409);
});

for (const [name, change] of Object.entries({
  'moneda CL': { moneda: 'CL' }, 'moneda clp': { moneda: 'clp' }, 'amount negativo': { amount: -1 }, 'amount decimal': { amount: 1.5 },
  'amount texto': { amount: '10' }, 'nombre vacío': { campaignName: '  ' }, 'sellerId cero': { sellerId: 0 }, 'status vacío': { status: '' },
  'fecha con otro formato': { endingAt: '2027-02-01T00:00:00' }, 'fecha inexistente': { endingAt: '2027-02-30 00:00:00' },
  'endingAt igual a createdAt': { endingAt: base.createdAt }, 'campo desconocido': { currency: 'CLP' }, 'campaignId texto': { campaignId: '5' }, 'campaignId null': { campaignId: null },
})) test(`POST rechaza ${name} con 400`, async () => {
  const r = await call('POST', '/campaigns', { ...base, ...change });
  assert.equal(r.status, 400);
  const field = Object.keys(change)[0];
  assert.ok(r.body.details[field], `detalle para ${field}: ${JSON.stringify(r.body)}`);
  assert.deepEqual((await call('GET', '/campaigns')).body, []);
});

test('POST informa todos los campos obligatorios que faltan', async () => {
  const r = await call('POST', '/campaigns', {});
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.body.details).sort(), ['amount', 'campaignName', 'endingAt', 'moneda', 'sellerId', 'status']);
});

for (const raw of ['{mal', '[]', 'null', '"x"']) test(`cuerpo ${raw} responde 400`, async () => {
  assert.equal((await call('POST', '/campaigns', raw)).status, 400);
});

test('conserva caracteres fuera de ASCII', async () => {
  const campaignName = 'Campaña Ñandú 🎉'.repeat(3000);
  assert.equal((await call('POST', '/campaigns', { ...base, campaignName })).body.campaignName, campaignName);
});
