# PideRD — Semana 4

Proyecto grupal de Programación de Dispositivos Móviles, Universidad Abierta para Adultos (UAPA).

Nuestro equipo está formado por Yohangel Ariel Jimenez Rodriguez, Ramón Antonio Hernández Contreras y Joel Pujols Vicioso. Continuamos la misma aplicación de comida dominicana de la Semana 3 y añadimos conectividad, almacenamiento local y sincronización de pedidos.

## Qué hace esta versión

- Conserva las pantallas Restaurantes, Menú de comidas y Carrito y pedido, con sus fotografías, menú lateral y gestos.
- Muestra el estado de red con `@capacitor/network` y avisa cuando el dispositivo pierde la conexión.
- Guarda cada pedido confirmado primero en Ionic Storage. El registro incluye restaurante, productos, cantidades, modalidad de entrega, dirección cuando corresponde y total.
- Conserva los pedidos pendientes al cerrar y volver a abrir la aplicación.
- Envía los pendientes por HTTP al recuperar la red o abrir la app con conexión. También permite reintentar desde el carrito.
- Marca un pedido como sincronizado después de recibir la confirmación del servidor. Si falla el envío, lo conserva pendiente.
- Muestra los cinco pedidos guardados más recientes y la fecha de la última sincronización.

Se guardan los pedidos que el usuario confirma con **Guardar pedido**. El carrito que todavía se está preparando no se guarda como borrador. Los restaurantes, precios y pedidos son de demostración; no se realizan cobros ni envíos.

**Tener red no significa que el servidor esté disponible.** Puede aparecer “En línea” y seguir habiendo pedidos pendientes si el servidor está apagado o la dirección es incorrecta. La aplicación informa del error y vuelve a intentarlo sin borrar esos pedidos.

## Ejecutar en el equipo

Requiere una versión de Node.js compatible con el proyecto: 22.22.3 o superior de la rama 22, 24.15 o superior de la rama 24, o 26 o superior. Se recomienda Node.js 24 LTS.

Desde la carpeta del proyecto:

```sh
npm ci
npm run demo
```

Abrir [PideRD en el navegador](http://127.0.0.1:8104). Este comando inicia la interfaz en el puerto **8104** y el servidor en el **4404**. La primera compilación puede tardar unos segundos. Para detener ambos procesos, pulsar `Ctrl+C` en la terminal.

También se pueden ejecutar por separado, cada uno en su terminal:

```sh
npm run server
```

```sh
npm start
```

En el navegador, `/api/pedidos` se comunica con el servidor mediante `proxy.conf.json`. No hace falta cambiar esa dirección para la prueba web local.

## Probar en un teléfono Android por WiFi

El teléfono necesita tener instalada la compilación Android de esta versión. La interfaz del APK y las fotografías están incluidas en la aplicación; el servidor se ejecuta en el equipo.

1. Conectar el equipo y el teléfono a la misma red WiFi.
2. En una terminal de Windows, dentro del proyecto, ejecutar:

   ```powershell
   npm run server:lan
   ```

3. En otra terminal ejecutar `ipconfig` y buscar la dirección IPv4 del adaptador WiFi activo.
4. En PideRD abrir **Carrito y pedido**, bajar hasta **Servidor de la práctica**, desplegarlo y escribir la dirección del equipo. Por ejemplo, si su IPv4 fuera `192.168.1.25`, usar `http://192.168.1.25:4404/api/pedidos`. Es una dirección de ejemplo: hay que sustituirla por la del equipo.
5. Pulsar **Guardar dirección**. Esta configuración queda guardada en el dispositivo.

Si Windows solicita acceso de Node.js a la red, permitirlo en la red privada que se usa para la práctica. Para comprobar el servidor desde el teléfono, abrir `http://IP_DEL_EQUIPO:4404/health` sustituyendo `IP_DEL_EQUIPO`. Una respuesta JSON con `ok: true` indica que el teléfono puede llegar al servidor. Si no responde, revisar la IP, la red WiFi y el acceso al puerto 4404.

En el emulador oficial de Android, la dirección inicial es `http://10.0.2.2:4404/api/pedidos`. En un teléfono físico se debe usar la IP del equipo. El modo LAN expone este servidor de práctica a la red local; está pensado para pruebas con datos ficticios.

## Comprobar el trabajo sin conexión

1. Iniciar el servidor y abrir PideRD. En Android, guardar la dirección correcta del equipo.
2. Elegir un restaurante y agregar un plato al carrito. Para simplificar la prueba, seleccionar **Recoger en el local**.
3. Desactivar WiFi y datos móviles, o activar modo avión, y comprobar el aviso **Sin conexión**.
4. Pulsar **Guardar pedido sin conexión**. Debe aparecer **Guardado local · Pendiente** en **Mis pedidos guardados**.
5. Cerrar la app y volver a abrirla: el pedido confirmado debe seguir guardado.
6. Recuperar la conexión manteniendo el servidor encendido. El registro debe cambiar a **Sincronizado** al recibir la confirmación.
7. Comprobar el pedido recibido en [la API local](http://127.0.0.1:4404/api/pedidos). Los reintentos usan el mismo ID para evitar duplicarlo.

Otra prueba útil es detener el servidor sin desconectar la red, guardar un pedido y volver a iniciar el servidor. El pedido permanece pendiente hasta que pueda enviarse. Mientras la app está abierta y tiene red, vuelve a intentarlo cada 15 segundos; también está el botón **Reintentar sincronización**.

En una prueba web hay que cargar la interfaz antes de desconectar la red. Esta entrega no incorpora un service worker para instalar o iniciar el sitio web sin conexión; el arranque sin red corresponde a la aplicación Android que lleva los recursos incluidos.

## Servidor y almacenamiento

El servidor usa los módulos incluidos en Node.js. Sus rutas son:

| Método y ruta | Función |
| --- | --- |
| `GET /health` | Comprobar si el servidor responde. |
| `POST /api/pedidos` | Validar y guardar un pedido; devolver su confirmación. |
| `GET /api/pedidos` | Consultar los pedidos recibidos durante la práctica. |

El archivo `server/data/pedidos.json` se crea al recibir pedidos. El servidor confirma después de guardar el archivo. Si recibe otra vez el mismo ID con el mismo contenido, devuelve la confirmación anterior. Si ese ID tiene otro contenido, responde con un error de conflicto.

Ionic Storage se inicializa con `await storage.create()` y usa IndexedDB con LocalStorage como alternativa. La cola local se modifica de forma ordenada para conservar los pedidos que se agregan durante una sincronización. Los registros confirmados por el servidor permanecen en el historial local.

Usar direcciones ficticias. La cola del dispositivo y los datos del servidor son información de la práctica; `server/data/` está excluido de Git. Desinstalar la aplicación o borrar sus datos elimina su almacenamiento local.

## Pruebas y compilación web

```sh
npm test
npm run test:server
npm run build
```

Las pruebas automatizadas verificadas suman **22**: 16 de lógica de la aplicación y 6 del servidor. Incluyen persistencia, fallos de envío, confirmaciones por ID, pedidos agregados durante el envío y prevención de duplicados. Estos resultados no sustituyen una prueba manual en un teléfono Android.

## Preparar la compilación Android de práctica

El proyecto usa Capacitor 8. Para compilar se necesitan Android Studio compatible, **JDK 21**, Android SDK Platform **36** y las herramientas de compilación de Android. El dispositivo necesita Android 7.0 / API 24 o superior. La [guía de Capacitor 8](https://capacitorjs.com/docs/updating/8-0) describe las versiones de Android Studio y SDK de esta versión.

```sh
npm run android:sync
npm run android:open
```

En Android Studio, esperar la sincronización de Gradle, seleccionar un dispositivo o emulador y ejecutar **Run**. Para generar el APK debug desde PowerShell, después de sincronizar:

```powershell
Set-Location android
.\gradlew.bat assembleDebug
```

El resultado se genera en `android/app/build/outputs/apk/debug/app-debug.apk`. La configuración **debug** permite HTTP para comunicarse con el servidor local de la práctica. No es una configuración de publicación comercial. `android/local.properties` debe generarse en cada equipo con su propia ruta del SDK.

La compilación web y las pruebas de lógica no demuestran por sí solas que se haya compilado o probado el APK. La comprobación en el teléfono y el video se documentan con evidencias reales por separado.

## Organización del código

| Carpeta o archivo | Contenido |
| --- | --- |
| `src/app/pages/` | Restaurantes, menú y carrito. |
| `src/app/components/connectivity-banner.component.ts` | Aviso de conexión y sincronización. |
| `src/app/core/network.service.ts` | Consulta de red y cambios de conectividad. |
| `src/app/core/offline-orders.service.ts` | Ionic Storage, envío HTTP y reintentos. |
| `src/app/core/queue-repository.ts` | Cola persistente y confirmación individual de pedidos. |
| `src/app/core/offline.models.ts` | Tipos de pedidos guardados y respuestas del servidor. |
| `src/app/gestures/` | Pulsación prolongada y ampliación de fotografías. |
| `src/assets/` | Catálogo y fotografías locales. |
| `server/` | API local y pruebas del servidor. |
| `scripts/demo.mjs` | Inicio conjunto de interfaz y servidor. |
| `android/` | Proyecto nativo de la aplicación. |

## Fotografías y referencias técnicas

Los créditos y licencias de las imágenes están en [FUENTES_FOTOS.md](src/assets/images/FUENTES_FOTOS.md) y en el menú lateral. El ícono editable está en [branding/piderd-icon.svg](branding/piderd-icon.svg); se incluye la [licencia de Ionicons](branding/IONICONS-LICENSE.txt).

- [Capacitor Network: consulta y cambios del estado de red](https://capacitorjs.com/docs/v8/apis/network).
- [Ionic Storage: inicialización y almacenamiento](https://github.com/ionic-team/ionic-storage).
- [Capacitor 8: requisitos y actualización de Android](https://capacitorjs.com/docs/updating/8-0).
