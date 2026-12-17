# Butaca — Reproductor IPTV local (PWA)

Butaca es un reproductor IPTV que **solo reproduce las listas que aporta el usuario**. No incluye canales, películas, series, listas ni contenido de ningún tipo. Tus listas, tu catálogo y tus credenciales se quedan en tu dispositivo.

> **Estado actual: Fase 3 de 5 completada** — carga de listas (M3U por URL, archivo local y Xtream Codes), caja fuerte cifrada, caché local, navegación por categorías con carátulas, fichas, temporadas/episodios, corrección manual de grupos y **reproductor integrado** (HLS, MPEG-TS, MP4/MKV nativo, controles, pistas, aspecto, zapping y reintentos). Favoritos/continuar viendo/búsqueda y la EPG llegan en las fases siguientes.

---

## Stack

- **React + TypeScript + Vite** (PWA instalable) con CSS propio y tokens de diseño (Instrument Serif + Instrument Sans, tema claro/oscuro).
- **hls.js** (HLS), **mpegts.js** (MPEG-TS sobre HTTP) y `<video>` nativo (MP4/MKV/WebM según el navegador).
- **IndexedDB (Dexie) + Web Workers + WebCrypto/hash-wasm**: catálogo indexado y paginado, parseo/descarga/reclasificación fuera del hilo principal, caja fuerte cifrada.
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
```

### Fuentes sintéticas para probar sin contenido real

```bash
# Lista M3U pequeña, HLS, Xtream y medios simulados en http://127.0.0.1:8790
npm run mock:sources
#   Lista M3U:   http://127.0.0.1:8790/lista.m3u
#   Lista media: http://127.0.0.1:8790/lista-media.m3u  (requiere generate:media)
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

Los scripts `scripts/mock-sources.mjs`, `scripts/generate-m3u.mjs` y `scripts/generate-demo-media.mjs` son utilidades de desarrollo/pruebas: no forman parte del frontend empaquetado y no se cargan en la app.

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
- **Favoritos** mantiene su estado vacío/hoja de ruta hasta la Fase 4.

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
- «Continuar viendo», favoritos e historial **aún no guardan posición**; llegan en la Fase 4.

## Arquitectura

```text
src/
├─ domain/            # modelos, errores tipados, clasificación, texto y formato (sin React)
├─ data/
│  ├─ db/             # Dexie (esquema v2), listas, consultas paginadas y zapping, limpieza
│  ├─ parsers/        # m3u.ts: parser incremental puro y testeable
│  ├─ sources/        # xtreamClient.ts: API Xtream a través del proxy (incl. get_series_info)
│  └─ vault/          # crypto.ts (Argon2id + AES-GCM) y vaultService.ts
├─ services/
│  ├─ sync/           # types, catalogBuilder, syncEngine (worker), syncService (hilo principal)
│  ├─ reclassify/     # groupReclassifier (transacción atómica), servicio y mensajes del worker
│  ├─ playback/       # streamResolver.ts: M3U/Xtream → URL de proxy + tipo de motor
│  ├─ xtreamSeriesService.ts # parseXtreamSeriesInfo + carga/caché de episodios Xtream
│  ├─ proxyConfig.ts  # token opcional del proxy
│  └─ proxyClient.ts  # health check
├─ workers/           # sync.worker.ts (descarga+carga) y reclassify.worker.ts (corrección de grupos)
├─ state/             # Zustand: listas, caja fuerte, UI/tema, diálogos, catálogo, playerStore
├─ ui/
│  ├─ layout/         # AppShell (sidebar, cabecera móvil, barra inferior)
│  ├─ components/     # Modal, Toasts, LazyImage, PasswordField, SyncProgressPanel…
│  ├─ catalog/        # CatalogShell, CategoryNav, CatalogToolbar, MovieDetail, SeriesDetail,
│  │                  # GroupOverrideDialog, LoadMoreSentinel…
│  ├─ player/         # PlayerOverlay.tsx (controles, zapping, reintentos) y engines.ts
│  │                  # (HlsEngine, MpegtsEngine, NativeEngine, FailingEngine)
│  ├─ modals/         # ListFormModal (URL/archivo/Xtream), VaultModal
│  └─ screens/        # Onboarding, LivePage, MoviesPage, SeriesPage, FavoritesScreen, SettingsScreen
└─ styles/            # tokens, base, layout, components, screens, catalog, player
server/
├─ index.ts           # Express: /proxy, /proxy/health, estáticos + fallback SPA
├─ proxy.ts           # streaming, Range, CORS, reescritura HLS, timeouts, token
├─ hlsRewrite.ts      # reescritura pura de playlists HLS
└─ security.ts        # saneado de cabeceras y logs sin secretos
tests/                # Vitest: parser, clasificación, caja fuerte, sync, catálogo, reproductor, HLS
scripts/              # generador de M3U sintética, medios demo y mock de fuentes (solo desarrollo)
```

### Flujo de sincronización

1. La UI pide a la caja fuerte la URL o credenciales descifradas y lanza un **Web Worker dedicado** (`syncService`).
2. El worker descarga la lista a través del proxy (`/proxy?url=…&mode=list`) o lee el `File` local en streaming, y el parser va emitiendo entradas.
3. Las entradas se agrupan en lotes de 800, se clasifican (`CatalogBuilder`) y se escriben en IndexedDB con una **generación nueva**. Para Xtream se procesan los endpoints por lotes de 1.500.
4. Al terminar se guardan grupos y series y, en una transacción, la lista conmuta `activeGeneration`, contadores y fecha. Después se eliminan generaciones antiguas/huérfanas.
5. Si hay error antes de la conmutación se borran los datos parciales de la generación nueva, se registra `lastError` y la caché anterior sigue activa.

### Modelo de datos (IndexedDB, esquema v2)

- `lists`: metadatos de cada lista (`sourceType`, `sourceMeta` sin secretos, `secretRef`, `activeGeneration`, `counts`, `lastUpdated`, `lastError`).
- `groups`: categorías por lista/generación/tipo con contador y orden.
- `items`: canales y películas (`streamUrl` + `httpUserAgent`/`httpReferrer` para M3U; `xtreamStreamId` + `xtreamKind` + `containerExt` para Xtream, sin credenciales).
- `series` / `episodes`: series y episodios (M3U agrupado en la carga; Xtream con `xtreamSeriesId` y episodios cargados bajo demanda; los episodios M3U guardan también sus cabeceras opcionales).
- `overrides`: correcciones manuales por lista + grupo (`groupKey → kind`).
- `vault`: sal, parámetros KDF y payload cifrado.

Índices principales: `[listId+generation]`, `[listId+generation+kind]`, `[listId+generation+groupId]`, `[listId+generation+kind+order]`, `[listId+generation+groupId+order]`, `[listId+generation+order]`, `nameNorm`, `seriesId`, `[seriesId+season+episode]`, `xtreamSeriesId`. Los índices con `order` permiten paginar y hacer zapping (anterior/siguiente) sin recorrer toda la tabla.

### Resolución y reproducción

- `streamResolver.ts` transforma un elemento del catálogo en `{ url, type, live, displayOrigin, extension }`:
  - M3U: usa `streamUrl` y cabeceras opcionales; Xtream: reconstruye la URL con las credenciales descifradas de la caja fuerte (`/live|/movie|/series/…`), respetando `xtreamKind` si el grupo se reclasificó.
  - `type`: `hls` (`.m3u8`), `mpegts` (`.ts`/`.mpegts`) o `native` (resto).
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
- **Qué se cifra**: la URL completa de listas M3U (puede contener tokens) y el trío servidor/usuario/contraseña de Xtream. En `lists` solo se guarda `displayHost` (host sin credenciales) y la referencia al secreto.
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

`npm test` ejecuta 62 pruebas con Vitest (`fake-indexeddb` para IndexedDB):

- **Parser M3U**: atributos, comillas, valores sin comillas, comas en atributos/título, URLs con query/fragmento/comas/caracteres especiales, pipe de Kodi, `#EXTGRP`, `#EXTVLCOPT`, BOM/CRLF, líneas rotas, listas sin cabecera, HTML/JSON, fixture realista, chunks de 1 a 4096 caracteres y **100.000 entradas**.
- **Clasificación**: grupos, URLs, patrones de episodio, año/calidad, override manual y claves de grupo.
- **Caja fuerte**: creación, cifrado real, bloqueo/desbloqueo, contraseña incorrecta, persistencia, borrado, validaciones y payload corrupto.
- **Sincronización**: M3U por URL en streaming, fixture completo (incluidas cabeceras `httpUserAgent`/`httpReferrer`), refresco fallido que conserva la caché, overrides, errores de red/timeout/HTTP/formato, archivo local, Windows-1252, Xtream (endpoints, auth, formatos inválidos, sin credenciales en catálogo) y token del proxy.
- **Catálogo (Fase 2)**: paginación con índices v2, zapping anterior/siguiente con vuelta circular, reclasificación M3U y Xtream, persistencia de overrides, `get_series_info`, caché de episodios y errores.
- **Reproductor (Fase 3)**: detección de tipo por extensión/pista, resolución M3U a proxy (`hls=1`, `ua`, `ref`, token), resolución Xtream de directo/película/episodio con credenciales especiales, respeto de `xtreamKind`, exigencia de caja fuerte, rechazo de URLs inválidas sin filtrar secretos.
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

## Limitaciones conocidas y siguientes fases

- **Codecs/MKV**: el motor nativo depende de lo que admita el navegador. MKV con H.264/AAC puede reproducirse en Chromium, pero AC-3/E-AC-3/DTS, HEVC u otros códecs pueden fallar; se muestra un mensaje claro. No hay remux con FFmpeg en el proxy (posible mejora futura).
- **MPEG-TS**: solo HTTP(S) a través del proxy; no se soportan `udp://`, `rtp://`, `rtsp://` ni `rtmp://` en el navegador. La selección de audio/subtítulos no está disponible con `mpegts.js` (pista única).
- **Pistas**: la selección de audio/subtítulos depende del motor y del manifiesto (HLS multi-pista/WebVTT, o pistas nativas expuestas por el navegador). Subtítulos PGS/DVB incrustados en MPEG-TS no se muestran.
- **Reintentos**: los reintentos automáticos son por intento de reproducción del mismo stream; si la URL cambia de tokens, habría que volver a abrir el contenido.
- **Fase 4**: favoritos, continuar viendo (guardar posición en películas y episodios) e historial, además de la búsqueda global indexada. El reproductor ya expone tiempos y eventos necesarios para conectarlos.
- **Fase 5**: EPG XMLTV (ahora/siguiente), service worker offline e iconos PNG definitivos de la PWA, pulido de foco espacial para mando a distancia y verificación final.
- Las series Xtream no se pueden convertir a Directo/Películas desde la corrección de grupos; los episodios Xtream se cachean por generación y se recargan al actualizar la lista.
