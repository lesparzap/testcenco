import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach } from 'node:test';

export const PROJECT = join(import.meta.dirname, '../..');

export const base = {
  campaignName: 'Navidad',
  sellerId: 7,
  amount: 1000,
  moneda: 'CLP',
  status: 'ACTIVE',
  createdAt: '2027-01-01 00:00:00',
  endingAt: '2027-02-01 00:00:00',
};

// Levanta la API real antes de cada prueba, con una base temporal y un puerto libre propios.
export function useServer() {
  const dir = mkdtempSync(join(tmpdir(), 'campaigns-'));
  // expectedStderr: patrón que debe aparecer en stderr; si es null, stderr debe quedar vacío.
  const server = { dbFile: null, port: null, expectedStderr: null, call, restart };
  let child, url, stderr, count = 0;

  function start() {
    stderr = '';
    child = spawn(process.execPath, [join(PROJECT, 'index.js')], {
      env: { ...process.env, PORT: '0', DB_FILE: server.dbFile },
    });
    child.stderr.on('data', (data) => { stderr += data; });
    return new Promise((resolve, reject) => {
      let stdout = '';
      child.stdout.on('data', (data) => {
        stdout += data;
        url = /http:\/\/[\d.]+:\d+/.exec(stdout)?.[0];
        if (!url) return;
        server.port = Number(new URL(url).port);
        resolve();
      });
      child.once('exit', () => reject(new Error(`el servidor terminó sin escuchar: ${stderr}`)));
    });
  }

  function stop() {
    return new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('close', resolve);
      child.kill();
    });
  }

  async function restart() {
    await stop();
    await start();
  }

  async function call(method, path, body, contentType = 'application/json') {
    const raw = typeof body === 'string' ? body : body && JSON.stringify(body);
    const res = await fetch(url + path, {
      method,
      body: raw,
      headers: raw ? { 'content-type': contentType } : {},
      signal: AbortSignal.timeout(5000),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  beforeEach(async () => {
    server.dbFile = join(dir, `${++count}.db`);
    server.expectedStderr = null;
    await start();
  });
  afterEach(async () => {
    await stop();
    if (server.expectedStderr) assert.match(stderr, server.expectedStderr);
    else assert.equal(stderr, '', 'el servidor no debe escribir en stderr');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  return server;
}
