# PideRD — Unidad VI

Proyecto grupal de Programación de Dispositivos Móviles, UAPA.

- Joel Pujols Vicioso, 100078373.
- Ramón Antonio Hernández Contreras, 100071820.
- Yohangel Ariel Jiménez Rodríguez, 100075876.

Continuamos la aplicación de pedidos de comida con una sección de ubicación y entrega. Permite obtener la posición del teléfono, verla en un mapa, recibir lecturas continuas, comparar la distancia a una zona de recogida y consultar el acelerómetro.

## Instalar y probar

Instalar la APK de Unidad VI, versión 1.3.0, en un Android físico con servicios de ubicación y acelerómetro. Puede actualizar PideRD 1.2.0. Abrir el menú **Ubicación y entrega**.

1. Activar la ubicación del teléfono. Pulsar **Obtener ubicación** y conceder permiso de ubicación precisa mientras se usa la app. Revisar latitud, longitud, precisión y hora de la lectura.
2. Abrir **Mapa** y comprobar el marcador. Desplazar y acercar el mapa; usar **Recentrar** para volver al teléfono. Las teselas de OpenStreetMap necesitan Internet.
3. Pulsar **Iniciar rastreo**, esperar nuevas lecturas y comprobar contador, hora y posición. **Detener rastreo** libera la suscripción. Al cambiar de pantalla o dejar la app, se suspende el seguimiento.
4. Abrir **Zona**, indicar un radio entre 10 y 2000 metros y pulsar **Fijar punto aquí** con una ubicación reciente. La distancia al centro se calcula con Haversine. El resultado indica dentro o fuera del radio y avisa si la precisión alcanza el límite.
5. Para configurar otro centro, pulsar **Elegir punto en el mapa** y tocar el lugar de prueba. Esto modifica la zona de referencia, no las coordenadas del teléfono. Al grabarlo, explicar que se reconfigura el centro; no presentarlo como un desplazamiento físico.
6. Abrir **Sensor**, pulsar **Activar sensor** y mover suavemente el teléfono. Se muestran X, Y, Z y magnitud de aceleración **con gravedad**, en m/s². Pulsar **Detener sensor** al terminar.
7. Comprobar errores reales: apagar ubicación y solicitar una posición; denegar el permiso de PideRD desde Android y volver a solicitarla. Los botones del error permiten abrir los ajustes correspondientes. Restaurar los ajustes para continuar la prueba.

La app conserva la última lectura en memoria y muestra su hora; si la siguiente solicitud falla, aclara que no se trata de una posición nueva. El seguimiento y el sensor no se reanudan automáticamente al volver de los ajustes. No se guardan ni se envían las coordenadas al servidor de pedidos.

## Desarrollo

Requisitos: Node.js 24.15 o superior de la rama 24, npm, JDK 21 y Android SDK 36 para generar la APK. Se mantienen Ionic, Angular y Capacitor 8.

```sh
npm ci
npm start
npm test -- --maxWorkers=1
npm run build
npx cap sync android
npx cap open android
```

El servidor de desarrollo abre el puerto 8106. En localhost se puede revisar la implementación web con los permisos del navegador. La entrega se verifica en un teléfono físico; las pruebas automatizadas con fixtures no se presentan como evidencia del GPS o del acelerómetro del móvil.

El proyecto Android incluye sus fuentes y Gradle Wrapper. Configurar el SDK en Android Studio o en `android/local.properties`, que no se distribuye. La primera compilación necesita descargar las dependencias de Gradle/Maven.

## Organización

- `src/app/pages/location.page.*`: interfaz de ubicación, rastreo, zona y sensor.
- `src/app/core/location.service.ts`: plugin oficial de geolocalización, permisos, errores, suscripción y limpieza.
- `src/app/core/location-utils.ts`: validación de lecturas y distancia Haversine.
- `src/app/components/location-map.component.ts`: mapa Leaflet, marcador, precisión y zona.
- `src/app/core/motion.service.ts`: lecturas reales del acelerómetro mediante `@capacitor/motion`.
- `android/app/src/main/java/com/piderd/app/PideRDLocationSettingsPlugin.java`: apertura de ajustes de ubicación y permisos por una acción del usuario.

Los fixtures de coordenadas y eventos de los archivos `*.spec.ts` son datos de pruebas. La aplicación usa `Geolocation.getCurrentPosition()`, `Geolocation.watchPosition()` y eventos reales de Motion, sin un modo de GPS simulado.

## Permisos y funcionamiento

En Android se declaran `ACCESS_FINE_LOCATION` y `ACCESS_COARSE_LOCATION`. Se acepta la ubicación aproximada y se informa su precisión; para la demostración conviene conceder la ubicación precisa. No se solicita ubicación en segundo plano.

El rastreo funciona mientras la pantalla y la app están activas. Se limpian los watchers y listeners al detener, salir o poner la app en segundo plano. Si se interrumpe un watcher nativo, se informa el error y se ofrece un nuevo intento.

El mapa usa Leaflet 1.9.4 y teselas de OpenStreetMap por HTTPS, con atribución visible. La precisión se dibuja como un círculo. El punto de recogida es configurable para la práctica y no representa la dirección de un restaurante real.

El geofencing se calcula en la aplicación: distancia entre la lectura real y el centro de la zona, comparada con su radio. Es un cálculo en primer plano; no se instala un servicio de geofencing en segundo plano.

La lectura del acelerómetro incluye gravedad. Por eso, al mantener quieto el teléfono, los valores dependen de su orientación. Si no llegan eventos durante diez segundos, se retiran los listeners y se informa que no se recibieron lecturas.

## Entrega académica

La consigna de Unidad VI exige código completo en ZIP, repositorio GitHub accesible, al menos seis capturas reales y un video nuevo de dos a tres minutos. El informe Word o PDF lleva portada con RA4 y NRC 1191, proceso de desarrollo, capturas y enlaces.

Antes de entregar, instalar la APK en un Android, comprobar las funciones y completar las evidencias del informe. No reutilizar el video Bluetooth ni las capturas de la unidad anterior. Las imágenes privadas de las pruebas se incorporan al informe del equipo, no al repositorio público.

## Funciones anteriores

Se conservan restaurantes, menú, carrito, pedidos locales y envío de resúmenes por Bluetooth de las unidades anteriores. El servidor HTTP de pedidos se inicia con `npm run server:lan` para esa práctica. La sección de localización y sensores no depende de ese servidor.

## Fuentes técnicas

- [Geolocation de Capacitor 8](https://capacitorjs.com/docs/v8/apis/geolocation).
- [Motion de Capacitor 8](https://capacitorjs.com/docs/v8/apis/motion).
- [Leaflet 1.9.4](https://leafletjs.com/reference-1.9.4.html).
- [Política de teselas de OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/).
