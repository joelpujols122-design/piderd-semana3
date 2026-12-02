import { createOrdersServer } from './orders-server.mjs';

const host = process.argv.includes('--lan') ? '0.0.0.0' : process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4404);
const server = await createOrdersServer({ dataFile: process.env.DATA_FILE || undefined });
server.listen(port, host, () => {
  console.log(`PideRD Semana 4: servidor de práctica en http://${host}:${port}`);
  console.log('Se guardan pedidos de demostración. No se hacen cobros ni envíos.');
});
