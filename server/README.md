# Servidor de demostración de PideRD

Ejecutar desde la carpeta del proyecto:

```sh
node server/orders-server.mjs
```

Usa Node.js y sus módulos incluidos; no necesita otra instalación. Escucha en
`127.0.0.1:4404` y guarda los pedidos recibidos en `server/data/pedidos.json`.

- `GET /health`: comprueba que el servidor responde.
- `POST /api/pedidos`: valida y guarda un pedido; responde con su ID y hora de recepción.
- `GET /api/pedidos`: permite comprobar qué recibió el servidor.

Para repetir un envío se usa el mismo ID. El servidor devuelve la confirmación
anterior y no crea otra copia. Solo confirma después de guardar el archivo.

El emulador Android llega al equipo mediante `http://10.0.2.2:4404/api/pedidos`.
Para probar desde un teléfono por WiFi, se puede iniciar con `HOST=0.0.0.0` y
configurar en la app la IP local del equipo. Usar datos ficticios durante la práctica.
El servidor es una demostración local; no envía pedidos a restaurantes ni procesa pagos.

Pruebas del servidor:

```sh
node --test server/orders-server.test.mjs
```
