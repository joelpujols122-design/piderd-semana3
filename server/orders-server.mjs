import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const PRODUCTS = { pollo: { name: 'Pollo guisado', price: 300 }, jugo: { name: 'Jugo de chinola', price: 100 } };
const RESTAURANTS = new Set(['r1', 'r2', 'r3']);

export function normalizeOrder(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('El pedido debe ser un objeto.');
  if (typeof value.id !== 'string' || !/^[\w-]{8,100}$/.test(value.id)) throw new Error('Falta un identificador válido.');
  if (typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) throw new Error('Falta la fecha del pedido.');
  if (!RESTAURANTS.has(value.restaurantId) || typeof value.restaurantName !== 'string'
    || value.restaurantName.length > 100) throw new Error('Restaurante no válido.');
  if (!['delivery', 'pickup'].includes(value.deliveryMode)) throw new Error('Forma de entrega no válida.');
  if (typeof value.address !== 'string' || value.address.length > 300
    || (value.deliveryMode === 'delivery' && value.address.trim().length < 8)) throw new Error('Dirección de entrega no válida.');
  if (!Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 2) throw new Error('Productos no válidos.');
  const seen = new Set();
  const lines = value.lines.map(line => {
    const product = line?.product && PRODUCTS[line.product.id];
    if (!product || seen.has(line.product.id) || !Number.isInteger(line.quantity)
      || line.quantity < 1 || line.quantity > 20 || line.product.price !== product.price) {
      throw new Error('Producto o cantidad no válidos.');
    }
    seen.add(line.product.id);
    return { productId: line.product.id, name: product.name, price: product.price, quantity: line.quantity };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const delivery = value.deliveryMode === 'delivery' ? 80 : 0;
  if (value.totals?.subtotal !== subtotal || value.totals?.delivery !== delivery || value.totals?.total !== subtotal + delivery) {
    throw new Error('El total no corresponde a los productos.');
  }
  return { id: value.id, createdAt: value.createdAt, restaurantId: value.restaurantId,
    restaurantName: value.restaurantName.trim(), lines, deliveryMode: value.deliveryMode,
    address: value.deliveryMode === 'delivery' ? value.address.trim() : '',
    totals: { subtotal, delivery, total: subtotal + delivery } };
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('El pedido supera el tamaño permitido.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function createOrdersServer({ dataFile = path.join(here, 'data', 'pedidos.json') } = {}) {
  let records = [];
  try {
    const saved = JSON.parse(await readFile(dataFile, 'utf8'));
    if (!Array.isArray(saved) || saved.some(record => !record?.order?.id || !record?.receipt?.serverId)) {
      throw new Error('El archivo de pedidos no tiene el formato esperado.');
    }
    records = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let tail = Promise.resolve();
  const save = order => {
    const operation = tail.then(async () => {
      const existing = records.find(record => record.order.id === order.id);
      if (existing) {
        if (JSON.stringify(existing.order) !== JSON.stringify(order)) {
          return { status: 409, body: { error: 'Ese identificador ya pertenece a otro pedido.' } };
        }
        return { status: 200, body: existing.receipt };
      }
      const receipt = { accepted: true, id: order.id, serverId: `PDRD-${randomUUID()}`, receivedAt: new Date().toISOString() };
      const next = [...records, { order, receipt }];
      await mkdir(path.dirname(dataFile), { recursive: true });
      const temporary = `${dataFile}.tmp`;
      await writeFile(temporary, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', flush: true });
      await rename(temporary, dataFile);
      records = next;
      return { status: 201, body: receipt };
    });
    tail = operation.catch(() => {});
    return operation;
  };
  const server = http.createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (origin) {
      const allowed = origin === 'capacitor://localhost' || origin === 'ionic://localhost'
        || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (!allowed) { json(response, 403, { error: 'Origen no permitido para esta demostración local.' }); return; }
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
    }
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (request.method === 'OPTIONS') { json(response, 204, null); return; }
    if (request.method === 'GET' && pathname === '/health') {
      json(response, 200, { ok: true, service: 'PideRD Semana 4', demonstration: true }); return;
    }
    if (request.method === 'GET' && pathname === '/api/pedidos') {
      await tail;
      json(response, 200, { demonstration: true, count: records.length, orders: records }); return;
    }
    if (request.method !== 'POST' || pathname !== '/api/pedidos') {
      json(response, 404, { error: 'Ruta no encontrada.' }); return;
    }
    if (!request.headers['content-type']?.toLowerCase().includes('application/json')) {
      json(response, 415, { error: 'Usa Content-Type application/json.' }); return;
    }
    let order;
    try { order = normalizeOrder(await readBody(request)); }
    catch (error) { json(response, 400, { error: error.message }); return; }
    try {
      const result = await save(order);
      json(response, result.status, result.body);
    } catch {
      json(response, 503, { error: 'No se pudo guardar el pedido. El teléfono debe conservarlo pendiente.' });
    }
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4404);
  const host = process.env.HOST || '127.0.0.1';
  const server = await createOrdersServer({ dataFile: process.env.DATA_FILE || undefined });
  server.listen(port, host, () => {
    process.stdout.write(`PideRD: servidor de demostración en http://${host}:${port}\n`);
    process.stdout.write('Los pedidos se guardan en este equipo. No se realizan cobros ni envíos.\n');
  });
}
