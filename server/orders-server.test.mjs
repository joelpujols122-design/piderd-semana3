import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createOrdersServer } from './orders-server.mjs';

const example = id => ({ id, createdAt: '2026-12-01T20:00:00.000Z', restaurantId: 'r1',
  restaurantName: 'La Cocina Criolla', lines: [{ product: { id: 'pollo', name: 'Pollo guisado', price: 300 }, quantity: 1 }],
  deliveryMode: 'pickup', address: '', totals: { subtotal: 300, delivery: 0, total: 300 } });

async function fixture(run) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'piderd-server-'));
  const dataFile = path.join(folder, 'pedidos.json');
  let server = await createOrdersServer({ dataFile });
  const start = async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  let base = await start();
  const request = (value, options = {}) => fetch(base + '/api/pedidos', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...options.headers }, body: JSON.stringify(value),
  });
  const close = () => new Promise(resolve => server.close(resolve));
  try {
    await run({ request, dataFile, get: () => fetch(base + '/api/pedidos'),
      restart: async () => { await close(); server = await createOrdersServer({ dataFile }); base = await start(); } });
  } finally {
    await close();
    // Carpeta temporal específica de esta prueba, nunca datos reales de la app.
    assert.equal(path.dirname(folder), os.tmpdir());
    assert.ok(path.basename(folder).startsWith('piderd-server-'));
    await rm(folder, { recursive: true, force: true });
  }
}

test('guarda el pedido antes de confirmar y lo recupera al reiniciar', async () => {
  await fixture(async ({ request, dataFile, restart, get }) => {
    const response = await request(example('pedido-reinicio-1'));
    assert.equal(response.status, 201);
    const receipt = await response.json();
    assert.equal(receipt.accepted, true);
    assert.equal(JSON.parse(await readFile(dataFile, 'utf8')).length, 1);
    await restart();
    const list = await (await get()).json();
    assert.equal(list.count, 1);
    assert.equal(list.orders[0].receipt.serverId, receipt.serverId);
  });
});

test('dos reintentos simultáneos con el mismo ID crean una sola recepción', async () => {
  await fixture(async ({ request, get }) => {
    const responses = await Promise.all([request(example('pedido-reintento-1')), request(example('pedido-reintento-1'))]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
    const receipts = await Promise.all(responses.map(response => response.json()));
    assert.equal(receipts[0].serverId, receipts[1].serverId);
    assert.equal((await (await get()).json()).count, 1);
  });
});

test('rechaza un ID repetido con otro contenido y conserva el pedido anterior', async () => {
  await fixture(async ({ request, get }) => {
    await request(example('pedido-conflicto-1'));
    const changed = { ...example('pedido-conflicto-1'), restaurantId: 'r2', restaurantName: 'Sabor del Patio' };
    assert.equal((await request(changed)).status, 409);
    assert.equal((await (await get()).json()).count, 1);
  });
});

test('no confirma un pedido con total alterado ni datos incompletos', async () => {
  await fixture(async ({ request, get }) => {
    assert.equal((await request({ ...example('pedido-invalido-1'), totals: { subtotal: 1, delivery: 0, total: 1 } })).status, 400);
    assert.equal((await request({ id: 'pedido-invalido-2' })).status, 400);
    assert.equal((await (await get()).json()).count, 0);
  });
});

test('un archivo dañado produce error en vez de sobrescribir los pedidos', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'piderd-server-'));
  const dataFile = path.join(folder, 'pedidos.json');
  try {
    await writeFile(dataFile, '{incompleto', 'utf8');
    await assert.rejects(createOrdersServer({ dataFile }));
    assert.equal(await readFile(dataFile, 'utf8'), '{incompleto');
  } finally {
    assert.equal(path.dirname(folder), os.tmpdir());
    assert.ok(path.basename(folder).startsWith('piderd-server-'));
    await rm(folder, { recursive: true, force: true });
  }
});

test('solo permite los orígenes locales de la app', async () => {
  await fixture(async ({ request, get }) => {
    const rejected = await request(example('pedido-origen-1'), { headers: { Origin: 'https://sitio-ajeno.example' } });
    assert.equal(rejected.status, 403);
    const accepted = await request(example('pedido-origen-2'), { headers: { Origin: 'https://localhost' } });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.headers.get('access-control-allow-origin'), 'https://localhost');
    assert.equal((await (await get()).json()).count, 1);
  });
});
