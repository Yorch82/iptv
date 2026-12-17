/**
 * Reescritura de playlists HLS para que todas las peticiones (variantes, segmentos,
 * claves, init maps, pistas alternativas…) pasen por el proxy local.
 *
 * Funciones puras: no dependen de Express ni de red, fáciles de testear.
 */

export type HlsUriKind = 'variant' | 'segment' | 'uri';

export type MapProxyUrl = (absoluteUrl: string, kind: HlsUriKind) => string;

const URI_ATTRIBUTE = /URI="([^"]*)"/g;
const NON_HTTP_SCHEME = /^(?:data|skd|urn|mailto|javascript|blob|about):/i;

function rewriteUri(
  rawUri: string,
  baseUrl: string,
  mapUrl: MapProxyUrl,
  kind: HlsUriKind,
): string | null {
  const uri = rawUri.trim();
  if (!uri) return null;
  if (NON_HTTP_SCHEME.test(uri)) return null;
  try {
    const absolute = new URL(uri, baseUrl);
    if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return null;
    return mapUrl(absolute.toString(), kind);
  } catch {
    return null;
  }
}

/**
 * Reescribe una playlist HLS (master o media).
 * - Las líneas de variante tras #EXT-X-STREAM-INF se marcan como kind="variant".
 * - Los atributos URI="..." de etiquetas se reescriben resolviendo contra baseUrl.
 * - Los segmentos se marcan como kind="segment".
 * - Esquemas no HTTP (data:, skd:…) se dejan intactos.
 */
export function rewriteHlsPlaylist(text: string, baseUrl: string, mapUrl: MapProxyUrl): string {
  const lines = text.split(/\r?\n/);
  const output: string[] = [];
  let nextLineIsVariant = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      output.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      const upper = trimmed.toUpperCase();
      if (upper.startsWith('#EXT-X-STREAM-INF')) nextLineIsVariant = true;

      if (URI_ATTRIBUTE.test(trimmed)) {
        // RegExp con flag global: reiniciar lastIndex antes de usarlo en replace.
        URI_ATTRIBUTE.lastIndex = 0;
        const attributeKind: HlsUriKind =
          upper.startsWith('#EXT-X-MEDIA') || upper.startsWith('#EXT-X-I-FRAME-STREAM-INF')
            ? 'variant'
            : 'uri';
        const rewrittenTag = line.replace(URI_ATTRIBUTE, (match, rawUri: string) => {
          const rewritten = rewriteUri(rawUri, baseUrl, mapUrl, attributeKind);
          return rewritten === null ? match : `URI="${rewritten}"`;
        });
        URI_ATTRIBUTE.lastIndex = 0;
        output.push(rewrittenTag);
      } else {
        output.push(line);
      }
      continue;
    }

    const kind: HlsUriKind = nextLineIsVariant ? 'variant' : 'segment';
    nextLineIsVariant = false;
    const rewritten = rewriteUri(trimmed, baseUrl, mapUrl, kind);
    output.push(rewritten ?? line);
  }

  return output.join('\n');
}
