import { createServer } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { json } from 'node:stream/consumers';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 3000);
const DB_FILE = process.env.DB_FILE ?? join(import.meta.dirname, 'campaigns.db');

// --- Base de datos ---

const db = new DatabaseSync(DB_FILE);
db.exec(`
  CREATE TABLE IF NOT EXISTS campaigns (
    campaignId   INTEGER PRIMARY KEY AUTOINCREMENT,
    campaignName TEXT    NOT NULL,
    sellerId     INTEGER NOT NULL,
    amount       INTEGER NOT NULL,
    moneda       TEXT    NOT NULL,
    status       TEXT    NOT NULL,
    createdAt    TEXT    NOT NULL,
    endingAt     TEXT    NOT NULL
  ) STRICT
`);

const SQLITE_CONSTRAINT_PRIMARYKEY = 1555;

const queries = {
  list: db.prepare(`
    SELECT * FROM campaigns
    WHERE (:status IS NULL OR status = :status)
      AND (:sellerId IS NULL OR sellerId = :sellerId)
    ORDER BY campaignId
  `),
  find: db.prepare('SELECT * FROM campaigns WHERE campaignId = ?'),
  insert: db.prepare(`
    INSERT INTO campaigns (campaignId, campaignName, sellerId, amount, moneda, status, createdAt, endingAt)
    VALUES (:campaignId, :campaignName, :sellerId, :amount, :moneda, :status, :createdAt, :endingAt)
    RETURNING *
  `),
  update: db.prepare(`
    UPDATE campaigns
    SET campaignName = :campaignName, sellerId = :sellerId, amount = :amount, moneda = :moneda,
        status = :status, createdAt = :createdAt, endingAt = :endingAt
    WHERE campaignId = :campaignId
    RETURNING *
  `),
  remove: db.prepare('DELETE FROM campaigns WHERE campaignId = ?'),
};

// --- Validación ---

class HttpError extends Error {
  constructor(status, message, { details, headers } = {}) {
    super(message);
    Object.assign(this, { status, details, headers });
  }
}

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

// El viaje de ida y vuelta por Date descarta fechas inexistentes, como 2027-02-30.
function isDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return false;
  const iso = `${value.replace(' ', 'T')}.000Z`;
  const date = new Date(iso);
  return !Number.isNaN(date.getTime()) && date.toISOString() === iso;
}

const FIELDS = {
  campaignName: [isText, 'debe ser un texto no vacío'],
  sellerId: [isPositiveInteger, 'debe ser un entero positivo'],
  amount: [(value) => Number.isSafeInteger(value) && value >= 0, 'debe ser un entero mayor o igual a 0'],
  moneda: [(value) => CURRENCIES.has(value), 'debe ser un código ISO 4217, por ejemplo CLP'],
  status: [isText, 'debe ser un texto no vacío'],
  createdAt: [isDateTime, 'debe ser una fecha válida YYYY-MM-DD HH:mm:ss'],
  endingAt: [isDateTime, 'debe ser una fecha válida YYYY-MM-DD HH:mm:ss'],
};

function validate({ campaignId, ...data }) {
  const details = {};
  if (campaignId !== undefined && !isPositiveInteger(campaignId)) {
    details.campaignId = 'debe ser un entero positivo';
  }
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(FIELDS, key)) details[key] = 'campo desconocido';
  }
  for (const [key, [isValid, message]] of Object.entries(FIELDS)) {
    if (data[key] === undefined) details[key] = 'es obligatorio';
    else if (!isValid(data[key])) details[key] = message;
  }
  if (!details.createdAt && !details.endingAt && data.endingAt <= data.createdAt) {
    details.endingAt = 'debe ser posterior a createdAt';
  }
  if (Object.keys(details).length > 0) throw new HttpError(400, 'Datos inválidos', { details });
}

async function readBody(req) {
  let body;
  try {
    body = await json(req);
  } catch (error) {
    if (error instanceof SyntaxError) throw new HttpError(400, 'El cuerpo no es JSON válido');
    throw error;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo debe ser un objeto JSON');
  }
  return body;
}

// --- Handlers ---

// El locale sueco da el formato YYYY-MM-DD HH:mm:ss, en hora local.
const now = () => new Date().toLocaleString('sv-SE');

function findOrFail(id) {
  const campaign = queries.find.get(id);
  if (!campaign) throw new HttpError(404, `No existe la campaña ${id}`);
  return campaign;
}

function listCampaigns({ query }) {
  const filters = { status: query.get('status'), sellerId: query.get('sellerId') };
  return { status: 200, body: queries.list.all(filters) };
}

async function createCampaign({ req }) {
  const data = { createdAt: now(), ...(await readBody(req)) };
  validate(data);
  try {
    const campaign = queries.insert.get({ campaignId: null, ...data });
    return { status: 201, body: campaign, headers: { Location: `/campaigns/${campaign.campaignId}` } };
  } catch (error) {
    if (error.errcode !== SQLITE_CONSTRAINT_PRIMARYKEY) throw error;
    throw new HttpError(409, `Ya existe la campaña ${data.campaignId}`);
  }
}

function getCampaign({ id }) {
  return { status: 200, body: findOrFail(id) };
}

function saveCampaign(id, data) {
  validate(data);
  if (data.campaignId !== id) {
    throw new HttpError(400, 'Datos inválidos', { details: { campaignId: 'no se puede modificar' } });
  }
  return { status: 200, body: queries.update.get(data) };
}

async function replaceCampaign({ req, id }) {
  const body = await readBody(req);
  findOrFail(id);
  return saveCampaign(id, { campaignId: id, ...body });
}

async function patchCampaign({ req, id }) {
  const body = await readBody(req);
  return saveCampaign(id, { ...findOrFail(id), ...body });
}

function deleteCampaign({ id }) {
  findOrFail(id);
  queries.remove.run(id);
  return { status: 204 };
}

// --- Servidor ---

const COLLECTION = { GET: listCampaigns, POST: createCampaign };
const ITEM = { GET: getCampaign, PUT: replaceCampaign, PATCH: patchCampaign, DELETE: deleteCampaign };

function route(req) {
  const url = URL.parse(`http://${HOST}${req.url}`);
  const match = url && /^\/campaigns(?:\/(\d+))?$/.exec(url.pathname);
  if (!match) throw new HttpError(404, 'Ruta no encontrada');

  const methods = match[1] === undefined ? COLLECTION : ITEM;
  if (!Object.hasOwn(methods, req.method)) {
    throw new HttpError(405, 'Método no permitido', { headers: { Allow: Object.keys(methods).join(', ') } });
  }
  return methods[req.method]({ req, id: Number(match[1]), query: url.searchParams });
}

function send(res, { status, body, headers }) {
  if (body === undefined) return res.writeHead(status, headers).end();
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  try {
    send(res, await route(req));
  } catch (error) {
    if (error instanceof HttpError) {
      const { status, message, details, headers } = error;
      send(res, { status, headers, body: { error: message, details } });
    } else {
      console.error(error);
      send(res, { status: 500, body: { error: 'Error interno' } });
    }
  }
});

server.listen(PORT, HOST, () => console.log(`API escuchando en http://${HOST}:${PORT}/campaigns`));
