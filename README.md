# PideRD — Unidad V

Proyecto grupal de Programación de Dispositivos Móviles, UAPA.

- Joel Pujols Vicioso, 100078373.
- Ramón Antonio Hernández Contreras, 100071820.
- Yohangel Ariel Jiménez Rodríguez, 100075876.

La aplicación permite elegir un restaurante, preparar un carrito y compartir su resumen con otro teléfono Android por Bluetooth clásico. El segundo teléfono guarda el resumen y confirma la recepción. El intercambio no realiza cobros ni envía una compra real al restaurante.

## Probar con dos teléfonos

1. Instalar la APK 1.2.0 en ambos Android. Puede actualizar la versión anterior de PideRD.
2. Activar Bluetooth y vincular los teléfonos desde los ajustes de Android. Confirmar el código de vinculación en ambos.
3. Abrir PideRD en el receptor: menú → Compartir pedido → Recibir → Recibir un pedido. Autorizar el acceso a dispositivos cercanos si se solicita.
4. En el emisor, agregar productos al carrito. Abrir Compartir por Bluetooth, pulsar Actualizar lista y seleccionar el nombre del receptor. Autorizar el permiso si se solicita.
5. Pulsar Enviar pedido. Mantener ambas apps abiertas y los teléfonos cerca.
6. Comprobar el pedido en Pedidos recibidos del receptor y la confirmación de guardado en el emisor. Cerrar y abrir el receptor para revisar que el resumen permanece.

La espera inicial del receptor termina a los dos minutos. Si se agota, pulsar Recibir un pedido otra vez. No se necesita Internet, router ni servidor en la computadora para esta función. Otros dispositivos vinculados, como audífonos, pueden aparecer en la lista; elegir el otro teléfono con PideRD abierto.

Si el permiso fue rechazado permanentemente, habilitar Dispositivos cercanos en Ajustes de Android → Aplicaciones → PideRD → Permisos. Si falta el receptor o se interrumpe la conexión, la app informa el error y no confirma la entrega. Revisar el historial del receptor antes de reintentar. Los reintentos del mismo carrito durante la sesión conservan el identificador y no duplican la entrada. Al cambiar o vaciar el carrito comienza otro resumen; tras cerrar la app se crea una nueva sesión de envío.

## Desarrollo

Requisitos: Node.js 24.15 o superior de la rama 24, npm, JDK 21 y Android SDK 36. El proyecto usa Ionic, Angular y Capacitor 8. El plugin Bluetooth está en `android/app/src/main/java/com/piderd/app/PideRDBluetoothPlugin.java` y se registra en MainActivity.

```sh
npm ci
npm start
npm test -- --maxWorkers=1
npm run build
npx cap sync android
npx cap open android
```

En Android Studio se puede compilar e instalar la aplicación. El navegador permite revisar las pantallas; no realiza el intercambio Bluetooth clásico. El SDK se configura en el entorno local o en `android/local.properties`, archivo que no se distribuye.

## Comunicación y guardado

El enlace usa sockets RFCOMM seguros y un servicio propio, con dispositivos previamente vinculados. En Android 12 o superior se solicita BLUETOOTH_CONNECT; no se realiza descubrimiento desde la aplicación ni se solicitan ubicación, escaneo o anuncios Bluetooth.

Cada mensaje tiene una longitud limitada, versión e identificador. El receptor valida productos, cantidades y totales, guarda en Ionic Storage y después envía el ACK. Se rechazan identificadores con contenido diferente. Los sockets se cierran al cancelar, al salir de la pantalla, al dejar la aplicación o al vencer el tiempo de espera. Se comparte restaurante, productos, modalidad y total; la dirección no se incluye.

El historial Bluetooth se almacena separado de los pedidos pendientes del servidor de la práctica anterior. Recibir un resumen no lo marca como sincronizado con ese servidor.

## Verificación

Se comprobaron la compilación de la interfaz, 41 pruebas automatizadas y el diseño en navegador. Las pruebas revisan la validación, la persistencia, los reintentos y la confirmación posterior al guardado. La compilación de una APK y estas pruebas no sustituyen el ensayo físico con dos teléfonos.

La demostración de Unidad V debe grabarse con dos Android y durar como máximo tres minutos. El nuevo enlace se agrega al Word grupal después de comprobar la recepción real. No se reutiliza el video de la unidad anterior.

## Funciones de la práctica anterior

Se conservan el detector de red y los pedidos locales con sincronización HTTP. Para usarlos se mantiene `npm run server:lan`; en un teléfono físico debe configurarse la IP local vigente de la computadora. Este servidor es independiente de Bluetooth y no es necesario para la demostración de Unidad V.

## Consulta técnica

- [Bluetooth en Android](https://developer.android.com/develop/connectivity/bluetooth?hl=es-419).
- [Permisos de Bluetooth](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions?hl=es-419).
- [Conectar dispositivos Bluetooth](https://developer.android.com/develop/connectivity/bluetooth/connect-bluetooth-devices?hl=es-419).
