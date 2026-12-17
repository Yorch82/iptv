# Butaca — Reproductor IPTV local (PWA)

Butaca es un reproductor IPTV que **solo reproduce las listas que aporta el usuario**. No incluye canales, películas, series, listas ni contenido de ningún tipo. Tus listas, tu catálogo y tus credenciales se quedan en tu dispositivo.

> **Estado actual: Fase 5 de 5 completada** — carga de listas (M3U por URL, archivo local y Xtream Codes), caja fuerte cifrada, caché local, navegación por categorías con carátulas, fichas, temporadas/episodios, corrección manual de grupos, **reproductor integrado** (HLS, MPEG-TS, MP4/MKV nativo, controles, pistas, aspecto, zapping y reintentos), **biblioteca personal** (favoritos, «Continuar viendo» con posición guardada e historial reciente), **buscador global** indexado en un Web Worker, **guía EPG XMLTV** (ahora/siguiente en Directo y en el reproductor), **PWA instalable con service worker y funcionamiento sin conexión** y **navegación espacial con flechas para mando a distancia**.

---

## Stack

- **React + TypeScript + Vite** (PWA instalable) con CSS propio y tokens de diseño (Instrument Serif + Instrument Sans, tema claro/oscuro).
- **hls.js** (HLS), **mpegts.js** (MPEG-TS sobre HTTP) y `<video>` nativo (MP4/MKV/WebM según el navegador).
- **IndexedDB (Dexie) + Web Workers + WebCrypto/hash-wasm**: catálogo indexado y paginado, parseo/descarga/reclasificación/EPG/búsqueda fuera del hilo principal, caja fuerte cifrada.
- **Service worker propio y sin dependencias** (generado en la build con precache versionado), manifest PWA e iconos PNG generados por script.
- **Node + Express** como proxy local y servidor de la build: resuelve CORS, `Range`, reescritura de HLS y streaming sin bufferizar.

## Requisitos

- Node.js 20.19+ (recomendado 22.12+ o superior; desarrollado con Node 26) y npm.
- Navegador Chromium/Firefox/Safari actualizado con Media Source Extensions.
- Opcional: FFmpeg en el PATH solo para regenerar los medios sintéticos de prueba del reproductor.

## Puesta en marcha

```bash
npm install

# Desarrollo: proxy en :8787 + interfaz Vite en :5173
npm run dev
# Abre http://localhost:5173

# Producción: compila y sirve la app + proxy en un solo proceso
npm run build
npm start
# Abre http://localhost:8787

# Pruebas y comprobación de tipos
npm test
npm run typecheck

# Regenerar los iconos PNG de la PWA (ya incluidos en public/icons)
npm run generate:icons
```

> La PWA (service worker, precache y funcionamiento sin conexión) solo se activa en la build de producción (`npm run build && npm start`). En desarrollo (`npm run dev`) no se registra ningún service worker para evitar cachés obsoletas.

### App para Android TV / Fire TV

En `firetv/` hay un contenedor Android mínimo (WebView a pantalla completa, `com.butaca.tv`) para usar Butaca en un Fire TV o Android TV con mando a distancia: las flechas usan la navegación espacial de la web, OK pulsa el elemento enfocado y Atrás cierra el reproductor/modales. Carga la app desde el proxy del PC (`http://<IP-del-PC>:8787`), por lo que el PC debe estar encendido con Butaca en marcha y el servidor escuchando en la red local: copia `.env.example` a `.env` y pon `HOST=0.0.0.0` (o define `HOST=0.0.0.0` al arrancar). La app web funciona también en contexto no seguro (HTTP en LAN): la caja fuerte usa `@noble/ciphers` (AES-256-GCM estándar, compatible con cajas creadas con WebCrypto) y los identificadores usan `crypto.randomUUID` con alternativa basada en `crypto.getRandomValues`. Instrucciones de compilación e instalación por ADB en `firetv/README.md`.

### Fuentes sintéticas para probar sin contenido real

```bash
# Lista M3U pequeña, HLS, Xtream y medios simulados en http://127.0.0.1:8790
npm run mock:sources
#   Lista M3U:   http://127.0.0.1:8790/lista.m3u
#   Lista media: http://127.0.0.1:8790/lista-media.m3u  (requiere generate:media; incluye x-tvg-url)
#   Sin extensión: http://127.0.0.1:8790/lista-sin-extension.m3u  (MPEG-TS, HLS y MP4 con URL sin extensión)
#   Guía XMLTV:  http://127.0.0.1:8790/guia.xml  ·  Xtream: http://127.0.0.1:8790/xmltv.php
#   HTML roto:   http://127.0.0.1:8790/lista-rota.html
#   Xtream:      servidor http://127.0.0.1:8790 · usuario demo · contraseña demo1234
#   HLS:         http://127.0.0.1:8790/hls/master.m3u8

# Medios sintéticos para el reproductor (barras de color + tono, 12 s) — requiere FFmpeg
npm run generate:media
#   Genera scripts/out/media: demo.mp4 · demo.mkv · demo.ts · hls/demo.m3u8
#   · hls-multi/ (2 pistas de audio + subtítulos WebVTT) · poster.jpg

# Opcional: lista sintética de 100.000 entradas (20 MB aprox.)
npm run generate:m3u -- --count 100000
#   URL en el mock: http://127.0.0.1:8790/lista-100k.m3u
```

Los scripts `scripts/mock-sources.mjs`, `scripts/generate-m3u.mjs`, `scripts/generate-demo-media.mjs` y `scripts/generate-icons.mjs` son utilidades de desarrollo/pruebas: no forman parte del frontend empaquetado y no se cargan en la app (el generador de iconos solo escribe `public/icons`).

## Qué incluye

### Fase 1 — Parser y carga de listas

- Alta de listas desde **URL M3U/M3U8**, **archivo local** (selector o arrastrar y soltar) y **Xtream Codes** (servidor, usuario, contraseña).
- Varias listas guardadas con nombre, lista activa seleccionable, edición (nombre y fuente), borrado con confirmación y cambio entre listas.
- **Parser M3U/EXTM3U** en streaming y en Web Worker: `tvg-id`, `tvg-name`, `tvg-logo`, `group-title`, título tras la coma, `#EXTGRP`, `#EXTVLCOPT`, opciones de pipe de Kodi, comillas simples/dobles, valores sin comillas, BOM, CRLF, UTF-8/Windows-1252 y tolerancia a líneas rotas.
- Descarga y análisis **incrementales por lotes**; lista de 100.000 entradas procesada en ~5 s con la interfaz libre.
- **Clasificación automática** en Canales en directo, Películas y Series (Xtream por endpoints; M3U por `group-title`, URL y nombre; series agrupadas en serie → temporada → episodio).
- **Caché local** en IndexedDB con generaciones: cada actualización se escribe aparte y solo se activa al completarse. Si falla o se cancela, la copia anterior queda intacta.
- **Progreso**, cancelación, reintento y errores claros: URL caída, HTTP 404/403/500, timeout, HTML/JSON en vez de M3U, lista vacía, autenticación Xtream y red.
- **Caja fuerte cifrada** con contraseña maestra (Argon2id + AES-256-GCM) para URLs de lista y credenciales Xtream; bloqueo/desbloqueo manual y al recargar.
- **Proxy local** con CORS, `Range`, reescritura HLS, token opcional y logs redactados.

### Fase 2 — Clasificación y navegación

- **Directo, Películas y Series** con navegación por categorías (panel lateral en escritorio/TV, chips desplazables en móvil), contador por grupo, filtro «Todos» + grupos en la URL (`?grupo=…`), skeletons, estados vacíos y errores.
- **Cuadrícula o lista** con vista persistente por sección, **carga diferida de imágenes**, placeholder animado y **fallback visual** si la URL falta o falla.
- **Paginación / scroll infinito** con `IntersectionObserver` y botón «Cargar más»; probado con 50.000 canales, 30.000 películas y 5.000 series (páginas siguientes en ~170-185 ms).
- **Ficha de película** (`/peliculas?item=…`): póster, título, año/valoración/formato, grupo, fuente, origen del stream, botón de reproducción y «Más de \<grupo\>».
- **Ficha de serie** (`/series?serie=…`): póster, sinopsis, reparto, dirección, géneros, año, valoración, **selector de temporada** y episodios `T01E02` con título, sinopsis y duración. En Xtream los episodios se cargan bajo demanda con `get_series_info` y se cachean por generación.
- **Corrección manual de la clasificación de un grupo** (lápiz en la categoría o botón en móvil): mueve el grupo entre Directo/Películas/Series sin re-descargar, en un Web Worker y transacción atómica. M3U permite todas las conversiones; Xtream permite Directo ↔ Películas conservando `xtreamKind`. La corrección sobrevive a los refrescos.
- Los favoritos con corazón, «Continuar viendo» y el historial se añaden en la Fase 4.

### Fase 3 — Reproductor

- **Reproductor integrado a pantalla completa** que se abre al pulsar un canal, «Reproducir» en una película o un episodio. Ya no hay ficha intermedia de canal.
- **Motores**:
  - **HLS** con `hls.js` (o HLS nativo en Safari): recuperación interna de errores de red/medios, pistas de audio alternativas, subtítulos WebVTT y niveles.
  - **MPEG-TS** sobre HTTP con `mpegts.js` (MSE + transmuxing en worker).
  - **Vídeo nativo** para MP4, WebM y MKV cuando el navegador admite el contenedor y sus códecs.
  - Todos los streams pasan por el **proxy local** (CORS, `Range`, reescritura HLS, token, `User-Agent`/`Referer` de la lista M3U cuando existen).
- **Controles**: play/pausa, barra de progreso con búfer y tiempos en VOD, retroceso/avance de 10 s, volumen con deslizador y silencio, pantalla completa (Fullscreen API), **selector de pista de audio**, **selector de subtítulos** y **relación de aspecto** (Automático, 16:9, 4:3, 2.35:1, Rellenar).
- **Pistas**: en HLS se listan las pistas reales del manifiesto (probado con un HLS de 2 audios + subtítulos WebVTT); el motor nativo usa `audioTracks`/`textTracks` si el navegador los expone; MPEG-TS muestra «Pista única» / «No disponibles» al no exponer selección.
- **Zapping**: canal anterior/siguiente con vuelta circular dentro de la categoría seleccionada (consultas indexadas a IndexedDB, sin cargar 50.000 canales en memoria). En series, episodio anterior/siguiente y **auto-siguiente** al terminar un episodio. En películas no hay zapping.
- **Reintentos automáticos**: hasta 3 reintentos con espera creciente (0,7 s / 1,4 s / 2,1 s) ante cortes o errores fatales; timeout de arranque de 20 s; los reintentos se reinician tras 1,5 s de reproducción estable. Si se agotan, se muestra un mensaje claro con «Reintentar», «Siguiente canal/episodio» (cuando aplica) y «Volver».
- **Mensajes de error claros**: stream no disponible (HTTP 403/404), red/proxy, timeout, formato/códec no compatible, MKV con códecs problemáticos (p. ej. AC-3/DTS) y caja fuerte bloqueada (el modal de desbloqueo aparece sobre el reproductor y se puede cancelar o reintentar).
- **Interfaz**: barra superior con título, grupo/serie/episodio, motor y origen; insignia «EN DIRECTO»; estados de preparación/carga/búfer/reintento; controles que se ocultan a los 3,5 s de inactividad y reaparecen con ratón, táctil o teclado; botón grande de reproducción si el navegador bloquea el autoplay.
- **Teclado / mando**: `Espacio` o `K` play/pausa, `M` silenciar, `F` pantalla completa, `←`/`→` retroceder/avanzar 10 s en VOD o zapping en directo, `↑`/`↓` volumen, `RePág`/`AvPág` zapping o episodio anterior/siguiente, `Esc` volver (o salir de pantalla completa). Trampa de foco dentro del reproductor y foco visible en todos los controles.
- **Responsive**: en móvil los controles se reorganizan en dos filas (transporte + selectores) verificados a 390 px.
- La posición de películas y episodios, los favoritos y el historial se integran en el reproductor en la Fase 4.

### Fase 4 — Biblioteca personal y búsqueda global

- **Claves estables de contenido** (`stableKey`): cada canal, película, serie y episodio tiene una clave independiente de la generación de la lista (hash de nombre + URL en M3U; `stream_id`/`series_id`/episodio en Xtream). Favoritos, progreso e historial sobreviven a los refrescos del catálogo. La migración a IndexedDB v3 rellena las claves en catálogos ya descargados.
- **Biblioteca por lista**: cada lista activa muestra su propia biblioteca personal (favoritos, progreso e historial se guardan con `listId` + `stableKey`).
- **Favoritos** de canales, películas y series:
  - Corazón en tarjetas (superpuesto al póster en cuadrícula y como botón hermano en filas), botón «Añadir a favoritos» en las fichas de película y serie, y corazón en la barra superior del reproductor.
  - Pantalla **Favoritos** (`/favoritos`) con filtros por tipo y contadores (Todos / Directo / Películas / Series), agrupada en Canales, Películas y Series; quitar un favorito lo actualiza al instante.
- **Continuar viendo**:
  - Guardado automático de la posición en películas y episodios cada ~4 s mientras se reproduce, al pausar, al cambiar de contenido y al cerrar el reproductor.
  - Al volver a reproducir un contenido con progreso guardado, se reanuda automáticamente en la posición anterior y se muestra el aviso «Reanudado en m:ss».
  - Al completar el contenido (≥ 95 % o evento `ended`) se borra el progreso; en series el auto-siguiente pasa al siguiente episodio conservando su propio progreso.
  - Rail «Continuar viendo» con póster, barra de progreso, tiempo restante y botón para quitarlo de la lista.
- **Historial reciente**: registra canales, películas y episodios al empezar a reproducir (con contador de reproducciones), ordenados del más reciente al más antiguo; se conservan las **100** entradas más recientes por lista. Permite eliminar una entrada o vaciar todo el historial con confirmación, sin afectar a favoritos ni al progreso.
- **Buscador global** (`/buscar`):
  - Índice en memoria construido en un **Web Worker** a partir de IndexedDB para canales, películas y series de la lista/generación activas; consultas con debounce de 70 ms.
  - Resultados instantáneos ordenados por relevancia (coincidencia exacta > prefijo > inicio de palabra > subcadena), sin distinguir mayúsculas ni acentos, con búsqueda por varios términos.
  - Filtros Todo / Directo / Películas / Series con contadores globales, paginación de 60 en 60 resultados, estado vacío y contador de elementos/tiempo de índice y consulta.
  - Abre canales directamente en el reproductor y películas/series en su ficha. Consulta y filtro sincronizados con la URL (`?q=…&tipo=…`).
  - Acceso desde la barra lateral, el botón de búsqueda en móvil y el atajo global `Ctrl/Cmd+K`.
  - Rendimiento medido con la lista sintética de 100.000 entradas (85.000 elementos de catálogo): indexado en ~1,0 s y consultas en 3,5–9,5 ms, incluida una búsqueda amplia con 50.000 coincidencias.

### Fase 5 — EPG XMLTV, PWA instalable y pulido

- **Guía EPG XMLTV (ahora / siguiente)**:
  - **Parser XMLTV en streaming** (`xmltv.ts`): extrae `<programme>` por trozos según llegan del proxy, tolera comillas simples/dobles, entidades, CDATA, títulos multilingües (prefiere `es`), fechas `YYYYMMDDhhmmss ±ZZZZ` y bloques corruptos. Solo conserva programas dentro de una ventana de **2 h antes a 48 h después** de la descarga.
  - **Fuentes de la guía**: se detecta automáticamente la cabecera `x-tvg-url` / `url-tvg` / `x-tvg` de las listas M3U; en Xtream se usa `xmltv.php` del servidor con las credenciales cifradas; y en cualquier lista (URL, archivo local o Xtream) puede indicarse una **URL de guía manual** en el alta/edición. La URL de la guía se guarda cifrada en la caja fuerte porque puede contener tokens.
  - **Descarga en un Web Worker** dedicado con progreso, cancelación y manejo de errores; cada descarga usa un `runId`, de modo que **si la nueva guía falla se conserva la anterior** y solo se registra el error. Al actualizar una lista se refresca la guía automáticamente si hay fuente disponible.
  - **Dónde se ve**: en **Directo** cada fila y tarjeta muestra «Ahora» (título y franja horaria) y «Después» (siguiente programa) emparejando por `tvg-id` / `epg_channel_id` normalizado; en el **reproductor en directo** la barra superior muestra ahora/siguiente y se actualiza al hacer zapping; en **Ajustes** cada lista muestra el estado de su guía (canales, programas, última actualización, errores) y un botón «Actualizar guía» con progreso y cancelación. La consulta usa el índice compuesto `[listId+channelId+start]` y se refresca cada minuto.
  - El mock de desarrollo sirve `/guia.xml` (canales de las listas M3U de prueba, incluido `x-tvg-url` en `lista-media.m3u` y `lista.m3u`) y `/xmltv.php` para Xtream, siempre relativo a la hora actual.
- **PWA instalable con funcionamiento sin conexión**:
  - **Iconos PNG** 192×192, 512×512, maskable 512×512 y apple-touch-icon 180×180 generados desde el mismo dibujo del favicon con `npm run generate:icons` (script propio sin dependencias), manifest con iconos, categorías y atajos (Directo, Películas, Series, Buscar) y metadatos para iOS/Android.
  - **Service worker propio** (`dist/sw.js`, generado en `npm run build` con la lista exacta de recursos y una versión derivada de su contenido): precachea el shell y todos los assets con hash (incluidos los workers), navegación **red primero con caída al `index.html` cacheado** (también ante 502/503/504), estáticos caché primero, limpieza de cachés antiguas y `skipWaiting`/`clients.claim`. **Nunca intercepta `/proxy`** ni peticiones externas (streams, listas, EPG, carátulas).
  - En producción se registra automáticamente y avisa con un toast cuando hay una versión nueva; en desarrollo no se registra. Verificado sirviendo la build con `npm start`: precache de 23 recursos, recarga y navegación SPA (`/buscar`) con el servidor detenido y `/proxy` sin cachear.
- **Navegación espacial con flechas (mando a distancia / TV)**:
  - Con las flechas del teclado o mando se recorre cualquier control visible (shell o capa de modal activa) eligiendo el candidato más cercano en esa dirección, prefiriendo los alineados y ignorando botones superpuestos dentro de una tarjeta (como el corazón de las carátulas).
  - No interfiere con el reproductor (que conserva sus flechas para avance, volumen y zapping), ni con campos de texto, `select` o deslizadores. El foco por flechas añade la clase `.spatial-focus` para garantizar un anillo visible aunque el navegador no aplique `:focus-visible`.
  - La lógica de selección (`services/a11y/spatialFocus.ts`) es pura y está cubierta con pruebas unitarias.

## Arquitectura

```text
src/
├─ domain/            # modelos, errores tipados, clasificación, texto, formato, epg.ts y stableKeys.ts (sin React)
├─ data/
│  ├─ db/             # Dexie (esquema v4), listas, consultas paginadas y zapping, EPG, limpieza
│  ├─ parsers/        # m3u.ts y xmltv.ts: parsers incrementales puros y testeables
│  ├─ sources/        # xtreamClient.ts: API Xtream a través del proxy (incl. get_series_info)
│  └─ vault/          # crypto.ts (Argon2id + AES-GCM) y vaultService.ts
├─ services/
│  ├─ sync/           # types, catalogBuilder, syncEngine (worker), syncService (hilo principal)
│  ├─ reclassify/     # groupReclassifier (transacción atómica), servicio y mensajes del worker
│  ├─ library/        # libraryService.ts: CRUD de favoritos, progreso e historial
│  ├─ search/         # searchTypes.ts y searchIndex.ts (puntuación/filtrado puros del buscador)
│  ├─ epg/            # types, epgSource (resolución de la fuente), epgEngine (worker),
│  │                  # epgService (hilo principal) y epgQueries (ahora/siguiente)
│  ├─ a11y/           # spatialFocus.ts: selección pura de destino para navegación con flechas
│  ├─ playback/       # streamResolver.ts: M3U/Xtream → URL de proxy + tipo de motor
│  ├─ xtreamSeriesService.ts # parseXtreamSeriesInfo + carga/caché de episodios Xtream
│  ├─ proxyConfig.ts  # token opcional del proxy
│  └─ proxyClient.ts  # health check
├─ pwa/               # sw.template.js (service worker generado en build) y registerServiceWorker.ts
├─ workers/           # sync.worker.ts, reclassify.worker.ts, search.worker.ts y epg.worker.ts
├─ state/             # Zustand: listas, caja fuerte, UI/tema, diálogos, catálogo, playerStore,
│                     # libraryStore/libraryHooks/libraryActions, useCatalogSearch, useFavoriteToggle,
│                     # epgStore/epgHooks y useSpatialNavigation
├─ ui/
│  ├─ layout/         # AppShell (sidebar, buscador, atajo Ctrl/Cmd+K, cabecera móvil, barra inferior)
│  ├─ components/     # Modal, Toasts, LazyImage, FavoriteButton, ConfirmDialog, SyncProgressPanel…
│  ├─ catalog/        # CatalogShell, CategoryNav, CatalogToolbar, MovieDetail, SeriesDetail,
│  │                  # GroupOverrideDialog, LoadMoreSentinel…
│  ├─ player/         # PlayerOverlay.tsx (controles, zapping, reintentos, favorito, progreso, historial, EPG)
│  │                  # y engines.ts (HlsEngine, MpegtsEngine, NativeEngine, FailingEngine)
│  ├─ modals/         # ListFormModal (URL/archivo/Xtream + guía XMLTV), VaultModal
│  └─ screens/        # Onboarding, LivePage (EPG ahora/siguiente), MoviesPage, SeriesPage,
│                     # FavoritesScreen, SearchPage, SettingsScreen (estado de la guía)
└─ styles/            # tokens, base, layout, components, screens, catalog, player, library, epg
public/
├─ manifest.webmanifest · favicon.svg
└─ icons/             # icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
server/
├─ index.ts           # Express: /proxy, /proxy/health, estáticos + fallback SPA
├─ proxy.ts           # streaming, Range, CORS, reescritura HLS, timeouts, token
├─ hlsRewrite.ts      # reescritura pura de playlists HLS
└─ security.ts        # saneado de cabeceras y logs sin secretos
tests/                # Vitest: parser M3U/XMLTV, clasificación, caja fuerte, sync, catálogo,
                      # reproductor, HLS, biblioteca/búsqueda, EPG y foco espacial
scripts/              # generador de M3U sintética, medios demo, iconos PWA y mock de fuentes
```

### Flujo de sincronización

1. La UI pide a la caja fuerte la URL o credenciales descifradas y lanza un **Web Worker dedicado** (`syncService`).
2. El worker descarga la lista a través del proxy (`/proxy?url=…&mode=list`) o lee el `File` local en streaming, y el parser va emitiendo entradas.
3. Las entradas se agrupan en lotes de 800, se clasifican (`CatalogBuilder`) y se escriben en IndexedDB con una **generación nueva**. Para Xtream se procesan los endpoints por lotes de 1.500.
4. Al terminar se guardan grupos y series y, en una transacción, la lista conmuta `activeGeneration`, contadores y fecha. Después se eliminan generaciones antiguas/huérfanas.
5. Si hay error antes de la conmutación se borran los datos parciales de la generación nueva, se registra `lastError` y la caché anterior sigue activa.

### Modelo de datos (IndexedDB, esquema v4)

- `lists`: metadatos de cada lista (`sourceType`, `sourceMeta` sin secretos, `secretRef`, `activeGeneration`, `counts`, `lastUpdated`, `lastError`, `epg` con el estado de la última guía: canales, programas, fecha y último error). `sourceMeta` incluye `epgUrlSource` (`header`/`manual`) y `epgSourceHost` (host visible, nunca la URL completa).
- `groups`: categorías por lista/generación/tipo con contador y orden.
- `items`: canales y películas (`streamUrl` + `httpUserAgent`/`httpReferrer` para M3U; `xtreamStreamId` + `xtreamKind` + `containerExt` para Xtream, sin credenciales) con `stableKey`.
- `series` / `episodes`: series y episodios con `stableKey` (M3U agrupado en la carga; Xtream con `xtreamSeriesId` y episodios cargados bajo demanda; los episodios M3U guardan también sus cabeceras opcionales).
- `overrides`: correcciones manuales por lista + grupo (`groupKey → kind`).
- `vault`: sal, parámetros KDF y payload cifrado.
- `favorites`: favoritos por lista + clave estable (`entityType` channel/movie/series, nombre, póster, grupo, fecha).
- `progress`: posición guardada de películas y episodios (`kind`, `stableKey`, `seriesStableKey`, título/subtítulo, póster, temporada/episodio, `positionSec`, `durationSec`, `updatedAt`). En episodios, `stableKey` es la clave del episodio.
- `history`: historial reciente por lista + clave estable (`entityType` channel/movie/episode, título/subtítulo, póster, `lastWatchedAt`, `playCount`), limitado a 100 entradas por lista.
- `epgPrograms`: programas XMLTV por lista (`channelId` normalizado, `start`/`end` en ms UTC, `title`, `desc`, `category` y `runId` de la descarga). Cada nueva descarga reemplaza solo los programas de su lista y mantiene los anteriores si falla. Se borran al eliminar la lista o al quitar su guía.

Índices principales: `[listId+generation]`, `[listId+generation+kind]`, `[listId+generation+groupId]`, `[listId+generation+kind+order]`, `[listId+generation+groupId+order]`, `[listId+generation+order]`, `nameNorm`, `seriesId`, `[seriesId+season+episode]`, `xtreamSeriesId`, `stableKey`, `[listId+entityType]`, `updatedAt`, `lastWatchedAt`, `runId`, `[listId+channelId+start]`, `[listId+start]`. Los índices con `order` permiten paginar y hacer zapping (anterior/siguiente) sin recorrer toda la tabla; el índice compuesto de EPG resuelve «ahora/siguiente» por canal sin escanear la tabla.

### Biblioteca personal y buscador

- **Claves estables** (`domain/stableKeys.ts`): `m:<hash64>` para canales/películas M3U (nombre normalizado + URL), `m:series:<hash64>` para series M3U (grupo + título normalizado), `m:series:…:e:<temporada>x<episodio>:<hash64>` para episodios M3U y `x:live|movie:<streamId>` / `x:series:<seriesId>` / `…:e:<episodeId>` para Xtream. La reclasificación de grupos y la carga bajo demanda de episodios Xtream generan las mismas claves.
- **Resolución de la biblioteca** (`useLibraryViews`): cruza los registros de `favorites`, `progress` y `history` de la lista activa con el catálogo de la generación activa mediante `stableKey`; los elementos que ya no existen en la lista simplemente no se muestran (no se borran del almacén).
- **Reproductor**: al resolver un stream VOD/episodio consulta `progress` y programa la reanudación cuando el vídeo conoce la duración; durante la reproducción actualiza el progreso y registra la entrada de historial una vez por contenido. `PlayerOverlay` también carga/actualiza el favorito del contenido en la barra superior.
- **Búsqueda**: `search.worker.ts` carga una vez los nombres normalizados (canales, películas y series) en un array en memoria y responde a `{type:'search'}` con `searchEntries` (puntuación y filtrado puros en `searchIndex.ts`). `useCatalogSearch` recrea el worker si cambia la lista/generación o el catálogo, descarta respuestas obsoletas por `requestId` y aplica un debounce de 70 ms.

### EPG XMLTV

- **Origen de la guía** (`services/epg/epgSource.ts`): `epgOrigin(list)` indica si la lista tiene guía (`xtream`, `header` o `manual`). Para Xtream se construye `…/xmltv.php?username=…&password=…` con las credenciales descifradas; para M3U se lee `epgUrl` del secreto cifrado de la lista. Al terminar una sincronización M3U, `listsStore` guarda en la caja fuerte la URL detectada en la cabecera (`x-tvg-url`/`url-tvg`/`x-tvg`) si el usuario no ha fijado una manual, y lanza el refresco de la guía.
- **Descarga y almacenamiento** (`epgEngine.ts` + `epg.worker.ts`): descarga a través de `/proxy?mode=list`, parsea en streaming con `XmltvStreamParser` (ventana `ahora − 2 h` … `ahora + 48 h`) y guarda por lotes en `epgPrograms` con el `runId` de la ejecución. Al completar elimina las ejecuciones anteriores de la lista y actualiza `lists.epg`; si falla (red, HTTP, HTML/JSON, guía vacía) borra solo su ejecución parcial y conserva la guía anterior anotando `lastError`.
- **Consulta ahora/siguiente** (`epgQueries.ts` + `epgHooks.ts`): `pickNowNext` es una función pura; `getNowNextForChannels` consulta el índice `[listId+channelId+start]` para los canales visibles de la página (o solo el canal en reproducción) y devuelve el programa en emisión (o el siguiente si hay hueco). `usePageEpg` y `useChannelEpg` se recargan al cambiar la página, el canal, la revisión de EPG o cada minuto.
- **Interfaz**: `LivePage` pinta `ChannelEpgRow`/`ChannelEpgCard` con etiquetas «Ahora» y «Después»; `PlayerOverlay` muestra `player-epg` en la barra superior solo en directo; `SettingsScreen` incluye `EpgSummary` por lista con estado, progreso, error y botón «Actualizar guía».

### PWA, service worker y navegación espacial

- **Build PWA**: el plugin `butacaServiceWorkerPlugin` de `vite.config.ts` recorre `dist/` al terminar, calcula un hash SHA-256 de nombres, contenidos y plantilla, y escribe `dist/sw.js` con la lista de precache y la versión. `manifest.webmanifest` e iconos viven en `public/`. `index.html` incluye iconos PNG, apple-touch-icon y metadatos móviles.
- **Service worker** (`src/pwa/sw.template.js`): `install` precachea todos los recursos y activa de inmediato; `activate` borra cachés `butaca-shell-*` antiguas y toma el control de las pestañas; `fetch` ignora métodos no GET, otros orígenes, `/sw.js` y `/proxy`, sirve navegación con red primero y caída a `/index.html` cacheado (también si la red devuelve 5xx) y responde estáticos desde caché con relleno en segundo plano. `registerServiceWorker.ts` solo registra en producción y avisa cuando hay una versión nueva.
- **Navegación espacial** (`useSpatialNavigation` + `findSpatialTarget`): escucha `ArrowUp/Down/Left/Right` cuando no hay reproductor abierto ni un control editable enfocado; limita los candidatos a la capa de modal activa (`[data-modal-layer]`) o al `.app-shell`, filtra elementos ocultos, fuera de pantalla, deshabilitados o marcados con `data-spatial-skip`, elige destino con `findSpatialTarget` y aplica foco visible `.spatial-focus`. Los corazones superpuestos de las tarjetas y el botón de quitar de «Continuar viendo» llevan `data-spatial-skip` para no robar la dirección; en filas, el corazón hermano sí es alcanzable con `→`.

### Resolución y reproducción

- `streamResolver.ts` transforma un elemento del catálogo en `{ url, type, live, displayOrigin, extension }`:
  - M3U: usa `streamUrl` y cabeceras opcionales; Xtream: reconstruye la URL con las credenciales descifradas de la caja fuerte (`/live|/movie|/series/…`), respetando `xtreamKind` si el grupo se reclasificó.
  - `type`: `hls` (`.m3u8`), `mpegts` (`.ts`/`.mpegts`) o `native` (resto).
  - **URL sin extensión**: muchas listas IPTV sirven los canales en directo en URLs como `http://host/live/usuario/clave/2401` que devuelven MPEG-TS (`video/mp2t`) o HLS (`#EXTM3U`). Antes de crear el motor, `sniffStream.ts` pide al proxy un pequeño rango inicial (`Range: bytes=0-4095`), inspecciona `Content-Type` y los primeros bytes (byte de sincronía `0x47` de MPEG-TS, `#EXTM3U`, firma `ftyp`…) y vuelve a resolver el stream con el motor adecuado (`forceType`). Si la sonda falla en un directo sin extensión se usa MPEG-TS como opción más habitual. También cubre películas sin extensión.
  - `url`: `/proxy?url=…` con `hls=1` para HLS, `token` si existe y `ua`/`ref` de la lista. Para MPEG-TS se convierte a URL absoluta porque `mpegts.js` transmuxa en un Worker.
- `PlayerOverlay.tsx` orquesta resolución (con desbloqueo de caja fuerte para Xtream), creación/destrucción del motor, controles, teclado, pantalla completa, aspecto, zapping/episodios, reintentos y mensajes. `engines.ts` aísla las particularidades de hls.js, mpegts.js y `<video>`.

## Proxy local y CORS

Los navegadores bloquean peticiones a otros dominios sin cabeceras CORS (listas M3U, API Xtream, playlists y segmentos HLS, MPEG-TS) y no permiten ciertas cabeceras desde `<video>`. Butaca incluye un proxy Node local:

- `GET /proxy?url=<url codificada>` reenvía en streaming cualquier URL `http(s)` con `Accept-Encoding: identity`, `Range`/`If-Range`, códigos `206` y `Content-Range`. No bufferiza vídeo.
- Las playlists HLS se detectan por tipo MIME, extensión `.m3u8` o el parámetro `hls=1`; si contienen `#EXT-X`, se reescriben todas las variantes, pistas de audio/subtítulos, segmentos, `#EXT-X-KEY`, `#EXT-X-MAP`, `#EXT-X-MEDIA`, etc. para que pasen también por `/proxy`.
- `mode=list` desactiva la reescritura (listas M3U de canales y API Xtream).
- CORS abierto (`Access-Control-Allow-Origin: *`), preflight `OPTIONS` y cabeceras expuestas (`Content-Range`, `Accept-Ranges`, etc.).
- Los errores del origen se propagan con su código HTTP sin reenviar el cuerpo; los fallos de red devuelven `502` y los timeouts `504`.
- **Logs**: solo `MÉTODO /proxy ESTADO duración`; nunca se registran URLs, tokens, credenciales ni cabeceras.
- `GET /proxy/health` informa del estado y de si se exige token.
- Por defecto escucha en `127.0.0.1:8787`. Si se expone en LAN con `HOST=0.0.0.0`, define `PROXY_TOKEN` e introdúcelo en **Ajustes → Proxy local** (se envía como `?token=` y se conserva en las URLs HLS reescritas).

## Seguridad

- **Caja fuerte**: contraseña maestra → Argon2id (19 MiB, 2 iteraciones, 32 bytes) → clave AES-256-GCM. Cada escritura usa un IV nuevo. La clave y los secretos descifrados solo viven en memoria; al recargar, la caja fuerte vuelve a estar bloqueada.
- **Qué se cifra**: la URL completa de listas M3U (puede contener tokens), la URL de la guía XMLTV (detectada en la cabecera o manual) y el trío servidor/usuario/contraseña de Xtream. En `lists` solo se guarda `displayHost`/`epgSourceHost` (hosts sin credenciales) y la referencia al secreto.
- **Xtream**: el catálogo guarda `stream_id`/`series_id`/`episode_id`, `xtreamKind` y extensión; nunca usuario, contraseña ni URLs de stream con credenciales. Las URLs se construyen en memoria al reproducir y se envían al proxy local.
- **M3U**: las URLs de los streams y las cabeceras opcionales (`User-Agent`/`Referer`) forman parte del catálogo local en IndexedDB para poder reproducir sin volver a descargar la lista; IndexedDB no está cifrado. No compartas el perfil del navegador si tus URLs de stream contienen tokens.
- **Token del proxy** (opcional): se guarda en `localStorage` (`butaca:proxyToken`), no en IndexedDB, y solo se usa si el proxy lo exige.
- El reproductor no escribe URLs ni credenciales en consola; los errores que muestra la interfaz nunca incluyen la URL completa del stream.
- Si olvidas la contraseña maestra no se pueden recuperar las credenciales cifradas; las listas y catálogos ya descargados siguen disponibles (incluidos los episodios Xtream ya cacheados).

## Variables de entorno

Copia `.env.example` a `.env` si lo necesitas (el servidor lo carga al arrancar y Vite lo lee para el proxy de desarrollo):

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `PORT` | `8787` | Puerto del proxy/servidor de producción |
| `HOST` | `127.0.0.1` | Interfaz de escucha |
| `PROXY_TIMEOUT_MS` | `20000` | Timeout de cabeceras del origen |
| `PROXY_TOKEN` | — | Token opcional para `/proxy` |

## Pruebas

`npm test` ejecuta 112 pruebas con Vitest (`fake-indexeddb` para IndexedDB):

- **Parser M3U**: atributos, comillas, valores sin comillas, comas en atributos/título, URLs con query/fragmento/comas/caracteres especiales, pipe de Kodi, `#EXTGRP`, `#EXTVLCOPT`, BOM/CRLF, líneas rotas, listas sin cabecera, HTML/JSON, fixture realista, chunks de 1 a 4096 caracteres y **100.000 entradas**.
- **Clasificación**: grupos, URLs, patrones de episodio, año/calidad, override manual y claves de grupo.
- **Caja fuerte**: creación, cifrado real, bloqueo/desbloqueo, contraseña incorrecta, persistencia, borrado, validaciones, payload corrupto y compatibilidad cruzada con payloads AES-GCM de WebCrypto; generación de UUID sin `crypto.randomUUID`.
- **Sincronización**: M3U por URL en streaming, fixture completo (incluidas cabeceras `httpUserAgent`/`httpReferrer`), refresco fallido que conserva la caché, overrides, errores de red/timeout/HTTP/formato, archivo local, Windows-1252, Xtream (endpoints, auth, formatos inválidos, sin credenciales en catálogo) y token del proxy.
- **Catálogo (Fase 2)**: paginación con índices v2, zapping anterior/siguiente con vuelta circular, reclasificación M3U y Xtream, persistencia de overrides, `get_series_info`, caché de episodios y errores.
- **Reproductor (Fase 3)**: detección de tipo por extensión/pista, resolución M3U a proxy (`hls=1`, `ua`, `ref`, token), resolución Xtream de directo/película/episodio con credenciales especiales, respeto de `xtreamKind`, exigencia de caja fuerte, rechazo de URLs inválidas sin filtrar secretos.
- **Biblioteca y búsqueda (Fase 4)**: claves estables deterministas y coincidentes con el cálculo legacy de migración, conservación entre generaciones y al reclasificar grupos (ida y vuelta), favoritos (alta/baja, aislamiento por lista), progreso (guardar/actualizar/borrar e ignorar registros inválidos), historial (`playCount`, límite de 100 por lista, borrado individual y vaciado por lista) y lógica pura del buscador (puntuación, orden, filtros con contadores, multi-término, acentos, límite y consultas en blanco).
- **EPG y foco espacial (Fase 5)**: fechas XMLTV con y sin zona, fechas imposibles, entidades XML y CDATA, parser en streaming con trozos de 1 a 511 caracteres, preferencia de título en español, filtro por ventana horaria, bloques corruptos/autocerrados; motor EPG con URL del proxy y token, escritura por lotes, reemplazo de la guía anterior, conservación de la guía previa ante errores HTTP o de formato, guía sin programas y lista inexistente; selección ahora/siguiente en límites de programa y huecos; y navegación espacial en cuadrícula, barra lateral, candidatos diagonales y botones superpuestos dentro de una tarjeta.
- **Detección de streams sin extensión**: clasificación por `Content-Type` y primeros bytes (MPEG-TS `0x47`, HLS `#EXTM3U`, MP4/WebM `ftyp`), respuestas HTML/JSON/desconocidas, `needsStreamSniff`, `resolveStream` con `forceType` (`mpegts`/`hls`) y sonda a través del proxy con rango pequeño, errores HTTP/red y cancelación.
- **Proxy/HLS**: reescritura de master y media playlists, propagación de token y utilidades de seguridad.

## Pruebas manuales sugeridas

Con `npm run mock:sources`, `npm run generate:media` y `npm run dev` en marcha:

### Carga de listas (Fase 1)

1. Abre `http://localhost:5173`: onboarding vacío. Añade **Desde una URL** `http://127.0.0.1:8790/lista.m3u`; crea la contraseña maestra.
2. En **Ajustes** añade **Xtream Codes** (`http://127.0.0.1:8790`, `demo`, `demo1234`). Prueba una contraseña incorrecta.
3. Añade un **Archivo local** (`tests/fixtures/realista.m3u`). Edita, actualiza, cambia de lista activa y elimina; prueba `lista-rota.html` y una URL inexistente.
4. Bloquea la caja fuerte y pulsa **Actualizar**: se pide desbloquear; cancelar no actualiza.
5. Carga la lista de 100.000 entradas desde `http://127.0.0.1:8790/lista-100k.m3u` y prueba **Cancelar** a mitad.

### Navegación y fichas (Fase 2)

6. Con **Lista demo** activa: en **Directo** verás 4 categorías con contador y 5 canales; en **Películas** la cuadrícula de pósters (con placeholder si falla la imagen); en **Series** abre «Mi Serie» y revisa temporada/episodios.
7. Con **Xtream renombrada**, abre «Mi Serie Xtream»: se pide desbloquear la caja fuerte y se cargan 2 temporadas / 4 episodios; al recargar y reabrir salen de caché.
8. **Corregir clasificación**: mueve «Noticias» de Directo a Películas con el lápiz, comprueba contadores y que se mantiene tras **Actualizar**; mueve un grupo de Películas a Series y viceversa. En un grupo de series Xtream las opciones no disponibles aparecen deshabilitadas.
9. Vuelve a cargar la lista de 100k y comprueba la paginación en Directo/Películas/Series.

### Reproductor (Fase 3)

10. Ejecuta `npm run generate:media` y añade la lista `http://127.0.0.1:8790/lista-media.m3u` (5 canales, 3 películas, 1 serie). Actívala.
11. **Directo → Canal HLS (demo)**: se abre el reproductor y empiezan las barras de color con sonido. Comprueba la insignia «EN DIRECTO», la barra superior y que los controles se ocultan a los ~3,5 s (vuelven con el ratón o una tecla).
12. **Zapping**: usa `→`/`AvPág` o los botones «Canal siguiente»: HLS → MPEG-TS → HLS 2 → HLS multi-audio → Canal caído → vuelta a HLS. En «Canal caído» verás «Se perdió la señal. Reintentando (1/3)…» hasta agotar los 3 reintentos y el error final con «Reintentar», «Siguiente canal» y «Volver».
13. **Pistas y aspecto** en «Canal HLS multi-audio (demo)»: el selector de audio ofrece «Español» y «English», el de subtítulos «Desactivados»/«Español» (se muestran los subtítulos de prueba). Cambia la relación de aspecto a 4:3 y 2.35:1 y observa el marco; prueba pantalla completa con `F` o el botón.
14. **Película MP4 (2024)**: reproduce desde su ficha, mueve la barra de progreso, usa `←`/`→` (±10 s), el deslizador de volumen, `M` para silenciar y los botones de retroceso/avance.
15. **Película MKV (2024)**: en Chromium con H.264/AAC reproduce de forma nativa; si tu navegador no admite el MKV o su códec verás un mensaje claro con la sugerencia de usar MP4/HLS. Prueba también «Película MPEG-TS (2024)» (VOD TS con barra de progreso).
16. **Serie Demo**: pulsa «Reproducir T01E01», avanza hasta cerca del final y comprueba que salta automáticamente a `T01E02`; los botones de episodio anterior/siguiente se deshabilitan en los extremos.
17. **Xtream**: bloquea la caja fuerte (o recarga), cambia a «Xtream renombrada» y pulsa «Canal Xtream Uno»: el modal de desbloqueo aparece sobre el reproductor; al desbloquear arranca el stream. Prueba también «Horizonte Rojo» desde su ficha.
18. Prueba `Esc` para volver, la trampa de foco con `Tab` y los atajos `Espacio`/`K`, `M`, `F`.

### Biblioteca personal y búsqueda (Fase 4)

19. Con **Media demo** activa, pulsa el corazón en **Directo → Canal HLS (demo)**, en la tarjeta de una película en **Películas** y en la tarjeta de «Serie Demo» en **Series**. Entra en las fichas de película y serie y comprueba que el botón muestra «En favoritos»; pruébalo también desde el corazón de la barra superior del reproductor.
20. Abre **Favoritos**: verás los grupos Canales / Películas / Series, los filtros con contador y los corazones activos. Cambia de filtro (Todos / Directo / Películas / Series), quita un favorito y comprueba que desaparece del grupo y del contador.
21. **Continuar viendo (película)**: reproduce «Película MP4 (2024)» unos segundos y púlsala en pausa o vuelve atrás. En **Favoritos** aparece en «Continuar viendo» con barra de progreso, tiempo restante y botón para quitarlo. Púlsala: el vídeo se reanuda en la posición guardada y muestra el aviso «Reanudado en m:ss». Déjala terminar: el progreso desaparece.
22. **Continuar viendo (episodios)**: en **Serie Demo**, reproduce `T01E01` unos segundos, pausa y vuelve. Aparece la tarjeta «Serie Demo · T01E01 · Primer episodio»; reanúdala, deja que termine y comprueba que salta automáticamente a `T01E02` y que el progreso de `T01E01` se borra al completarse.
23. **Historial reciente**: tras reproducir un canal, una película y un episodio, abre **Favoritos → Historial reciente**. Comprueba el tipo de cada entrada, elimina una con la ✕ y usa «Vaciar historial» con confirmación; los favoritos y «Continuar viendo» no cambian.
24. **Actualizar lista**: con favoritos y progreso guardados, pulsa **Actualizar** en la lista activa. Al terminar, los favoritos, el historial y «Continuar viendo» siguen ahí (las claves estables no dependen de la generación). Cambia a otra lista y verás su biblioteca independiente.
25. **Buscador**: pulsa «Buscar en tu catálogo» en la barra lateral o `Ctrl/Cmd+K`. Escribe `canal`, `película` o `serie` y observa los resultados instantáneos, los filtros con contador y el tiempo de consulta. Prueba mayúsculas/acentos (`senal`), varios términos (`canal hd`), una búsqueda sin resultados y «Mostrar más resultados». Abre un canal (se reproduce), una película (ficha) y una serie (ficha); comprueba que `?q=…&tipo=…` se refleja en la URL.
26. **Lista de 100.000 entradas**: añade `http://127.0.0.1:8790/lista-100k.m3u` y actívala. Abre el buscador: el índice de 85.000 elementos se prepara en ~1 s y las consultas responden en pocos milisegundos (prueba `canal de prueba 9999`, `serie de prueba 0123` y `canal`).

### EPG XMLTV, PWA y mando a distancia (Fase 5)

27. **EPG automática en M3U**: con el mock actualizado, activa **Media demo** y pulsa **Actualizar** en la lista (desbloquea la caja fuerte). La lista incluye `x-tvg-url="http://127.0.0.1:8790/guia.xml"`: al terminar el catálogo se descarga la guía sola y verás el toast «Guía XMLTV actualizada». En **Ajustes**, la tarjeta de Media demo muestra «10 canales · 70 programas» y el botón «Actualizar guía».
28. **Ahora / siguiente en Directo**: en **Directo** (vista de lista y de cuadrícula) cada canal muestra «Ahora» con título y franja horaria y «Después» con el siguiente programa; los canales sin EPG no muestran esa línea. Reproduce «Canal HLS (demo)»: en la barra superior del reproductor aparece la misma información; haz zapping a «Canal MPEG-TS (demo)» y comprueba que se actualiza.
29. **EPG Xtream**: activa **Xtream renombrada**, ve a **Ajustes** y pulsa «Actualizar guía» en su tarjeta. Se descarga `xmltv.php` con las credenciales cifradas (2 canales · 14 programas) y en **Directo** «Canal Xtream Uno/Dos» muestran ahora/siguiente (los canales sin `epg_channel_id` no).
30. **URL manual y errores**: en **Ajustes**, edita **Lista demo**, escribe `http://127.0.0.1:8790/guia.xml` en «Guía XMLTV (opcional)» y guarda: la guía se descarga al momento. Edita de nuevo y vacía el campo: la guía desaparece. Prueba una URL inexistente: se muestra el error y, si ya había guía, se conserva la anterior.
31. **PWA instalable y sin conexión**: ejecuta `npm run build && npm start`, abre `http://localhost:8787` y comprueba en el navegador que la app es instalable (icono, nombre «Butaca», atajos). En DevTools → Application revisa el service worker activo y la caché `butaca-shell-…`; recarga y verás el aviso de versión solo si publicas una build nueva. Detén el servidor (o activa «Sin conexión» en DevTools) y recarga o navega a `/buscar`: la interfaz carga desde caché; los streams y `/proxy` siguen sin cachearse.
32. **Mando a distancia / flechas**: en **Directo** pulsa las flechas sin tocar el ratón: el foco visible recorre categorías, tarjetas (derecha/izquierda/arriba/abajo) y el menú lateral hasta el contenido. Prueba también las flechas en un modal (por ejemplo, el diálogo de confirmación) y comprueba que dentro del reproductor las flechas siguen haciendo zapping/avance/volumen y en el buscador mueven el cursor del texto.
33. **URLs sin extensión**: añade `http://127.0.0.1:8790/lista-sin-extension.m3u` (2 canales y 1 película con URLs sin extensión). «Canal TS sin extensión (demo)» debe reproducirse con el motor **MPEG-TS**, «Canal HLS sin extensión (demo)» con **HLS** y «Película MP4 sin extensión (2024)» con vídeo nativo, detectando el contenido real antes de crear el motor.

## Limitaciones conocidas

- **Codecs/MKV**: el motor nativo depende de lo que admita el navegador. MKV con H.264/AAC puede reproducirse en Chromium, pero AC-3/E-AC-3/DTS, HEVC u otros códecs pueden fallar; se muestra un mensaje claro. No hay remux con FFmpeg en el proxy (posible mejora futura).
- **MPEG-TS**: solo HTTP(S) a través del proxy; no se soportan `udp://`, `rtp://`, `rtsp://` ni `rtmp://` en el navegador. La selección de audio/subtítulos no está disponible con `mpegts.js` (pista única).
- **Pistas**: la selección de audio/subtítulos depende del motor y del manifiesto (HLS multi-pista/WebVTT, o pistas nativas expuestas por el navegador). Subtítulos PGS/DVB incrustados en MPEG-TS no se muestran.
- **Reintentos**: los reintentos automáticos son por intento de reproducción del mismo stream; si la URL cambia de tokens, habría que volver a abrir el contenido.
- **Biblioteca y búsqueda**: la biblioteca personal se muestra por lista activa (no hay vista combinada de varias listas); el historial conserva las 100 entradas más recientes por lista aunque la pantalla muestra las 60 más recientes. La búsqueda cubre nombres de canales, películas y series (no episodios ni sinopsis) y el índice se reconstruye al abrir el buscador o al cambiar la lista/generación. Al convertir series en películas y volver a series, los episodios únicos sin código `SxxEyy` adoptan el nombre de la película como título (comportamiento previo de la reclasificación), por lo que su clave de episodio puede cambiar.
- **EPG**: se muestra «ahora / siguiente» por canal (no hay parrilla completa ni búsqueda de programas). Cada descarga guarda una ventana de 2 h antes a 48 h después; los canales sin `tvg-id`/`epg_channel_id` o cuyo id no coincida con el XMLTV (comparación normalizada por id, no por nombre) no muestran guía. El parser espera XMLTV en texto: el proxy pide `Accept-Encoding: identity`, así que un `.xml.gz` servido sin `Content-Encoding` no se descomprime.
- **PWA sin conexión**: el service worker cachea la interfaz y los datos locales (listas, catálogo, EPG, favoritos); reproducir streams, actualizar listas o descargar guías sigue requiriendo conexión. Las carátulas externas no se precachean y las cachés del service worker no van cifradas (igual que IndexedDB).
- **Navegación espacial**: las flechas no cambian el valor de deslizadores ni mueven el cursor en campos de texto (se usan sus controles nativos); los botones marcados con `data-spatial-skip` (corazones superpuestos de tarjetas y quitar de «Continuar viendo») quedan fuera del recorrido con flechas aunque siguen siendo accesibles con `Tab`.
- Las series Xtream no se pueden convertir a Directo/Películas desde la corrección de grupos; los episodios Xtream se cachean por generación y se recargan al actualizar la lista.
