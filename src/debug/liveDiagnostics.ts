/* TEMP DIAG: diagnóstico temporal de canales en directo (eliminar tras investigar). */
import { db } from '../data/db/database';
import type { CatalogItemRecord } from '../domain/models';
import { resolveStream, detectStreamType, extensionFromUrl } from '../services/playback/streamResolver';
import { getProxyToken } from '../services/proxyConfig';
import { buildProxyUrl } from '../services/proxyUrl';

const KNOWN_SEGMENTS = new Set([
  'live', 'movie', 'movies', 'series', 'vod', 'hls', 'play', 'stream', 'streams', 'index',
  'playlist', 'channels', 'tv', 'api', 'proxy', 'ts', 'm3u8', 'mp4', 'mkv', 'm3u', 'php',
]);

function maskedShape(raw: string): string {
  try {
    const url = new URL(raw);
    const segments = url.pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => {
        const lower = segment.toLowerCase();
        if (/^\d+$/.test(lower)) return ':n';
        const base = lower.split('.')[0] ?? '';
        if (KNOWN_SEGMENTS.has(base)) return lower;
        return ':x';
      });
    const ext = extensionFromUrl(raw);
    return `${url.protocol}//<host>${url.port ? ':' + url.port : ''}/${segments.join('/')}${ext ? '' : url.pathname ? '' : ''}${url.search ? '?…' : ''}`;
  } catch {
    return 'invalid';
  }
}

function counts(items: CatalogItemRecord[]) {
  const byScheme: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const byExt: Record<string, number> = {};
  const flags: Record<string, number> = {};
  const shapes: Record<string, number> = {};
  let invalid = 0;
  const bump = (obj: Record<string, number>, key: string) => {
    obj[key] = (obj[key] ?? 0) + 1;
  };
  for (const item of items) {
    const raw = item.streamUrl ?? '';
    try {
      const url = new URL(raw);
      bump(byScheme, url.protocol);
      if (url.port) bump(flags, 'hasPort');
      if (url.search) bump(flags, 'hasQuery');
      if (url.pathname.toLowerCase().includes('.m3u8')) bump(flags, 'hasM3u8InPath');
      if (/\/live\//i.test(url.pathname)) bump(flags, 'hasLiveSegment');
      if (/\/movie\//i.test(url.pathname)) bump(flags, 'hasMovieSegment');
      if (/\/series\//i.test(url.pathname)) bump(flags, 'hasSeriesSegment');
    } catch {
      invalid += 1;
    }
    const ext = extensionFromUrl(raw) ?? '(sin extensión)';
    bump(byExt, ext);
    bump(byType, detectStreamType(raw, item.containerExt).type);
    bump(shapes, maskedShape(raw));
  }
  return { byScheme, byType, byExt, flags, shapes: Object.entries(shapes).sort((a, b) => b[1] - a[1]).slice(0, 8), invalid };
}

async function probe(raw: string) {
  const type = detectStreamType(raw).type;
  const proxyUrl = buildProxyUrl(raw, {
    base: 'http://127.0.0.1:8787/proxy',
    token: getProxyToken() || undefined,
    hls: type === 'hls' ? true : undefined,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(proxyUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-65535' },
      signal: controller.signal,
    });
    const meta = {
      status: response.status,
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      contentRange: response.headers.get('content-range'),
      // Cabecera de reescritura HLS: el proxy añade el estado en cabeceras propias si existe.
      bytes: 0,
      hexHead: '',
      preview: '',
    };
    const reader = response.body?.getReader();
    if (reader) {
      const first = await reader.read();
      if (!first.done && first.value) {
        meta.bytes = first.value.byteLength;
        meta.hexHead = Array.from(first.value.subarray(0, 16))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join(' ');
        meta.preview = new TextDecoder()
          .decode(first.value.subarray(0, 240))
          .replace(/[\r\n]+/g, ' | ')
          .slice(0, 200);
      }
      void reader.cancel().catch(() => undefined);
    }
    clearTimeout(timer);
    return meta;
  } catch (error) {
    clearTimeout(timer);
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

export async function runLiveDiagnostics(): Promise<void> {
  try {
    const listId = localStorage.getItem('butaca:activeListId');
    const lists = await db.lists.toArray();
    const list = lists.find((item) => item.id === listId) ?? lists[0];
    if (!list || !list.activeGeneration) return;

    const generation = list.activeGeneration;
    const items = await db.items.where('[listId+generation]').equals([list.id, generation]).toArray();
    const live = items.filter((item) => item.kind === 'live');
    const movies = items.filter((item) => item.kind === 'movie');
    const groups = await db.groups.where('[listId+generation]').equals([list.id, generation]).toArray();
    const epgCount = await db.epgPrograms.where('listId').equals(list.id).count();

    const liveGroups = groups
      .filter((group) => group.kind === 'live')
      .sort((a, b) => b.count - a.count);

    // Resolución con el mismo código que usa el reproductor.
    const resolveErrors: Record<string, number> = {};
    const resolveTypes: Record<string, number> = {};
    const resolveLives: Record<string, number> = {};
    const resolvedSamples: Array<{ name: string; type: string; live: boolean; error?: string }> = [];
    for (const item of live.slice(0, 300)) {
      try {
        const resolved = resolveStream({ list, target: { kind: 'live', item } });
        resolveTypes[resolved.type] = (resolveTypes[resolved.type] ?? 0) + 1;
        resolveLives[String(resolved.live)] = (resolveLives[String(resolved.live)] ?? 0) + 1;
        if (resolvedSamples.length < 6) {
          resolvedSamples.push({ name: item.name.slice(0, 40), type: resolved.type, live: resolved.live });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 100) : String(error);
        resolveErrors[message] = (resolveErrors[message] ?? 0) + 1;
        if (resolvedSamples.length < 6) {
          resolvedSamples.push({ name: item.name.slice(0, 40), type: 'error', live: true, error: message });
        }
      }
    }

    // Sondear los dos primeros canales en directo con URL http(s) a través del proxy.
    const probeCandidates = live
      .filter((item) => item.streamUrl && /^https?:\/\//i.test(item.streamUrl.trim()) && !/example\.invalid/i.test(item.streamUrl))
      .slice(0, 2);
    const probes: Array<Record<string, unknown>> = [];
    for (const item of probeCandidates) {
      const type = detectStreamType(item.streamUrl ?? '', item.containerExt);
      probes.push({
        name: item.name.slice(0, 40),
        shape: maskedShape(item.streamUrl ?? ''),
        type: type.type,
        ext: type.extension,
        result: await probe(item.streamUrl ?? ''),
      });
    }

    const report = {
      at: new Date().toISOString(),
      ua: navigator.userAgent,
      url: location.href,
      list: {
        name: list.name,
        sourceType: list.sourceType,
        counts: list.counts,
        lastError: list.lastError ?? null,
        epg: list.epg ?? null,
        sourceMeta: list.sourceMeta,
      },
      totals: { items: items.length, live: live.length, movies: movies.length, groups: groups.length, liveGroups: liveGroups.length, epgPrograms: epgCount },
      groupsByKind: groups.reduce<Record<string, number>>((acc, group) => {
        acc[group.kind] = (acc[group.kind] ?? 0) + 1;
        return acc;
      }, {}),
      topLiveGroups: liveGroups.slice(0, 12).map((group) => ({ name: group.name.slice(0, 40), count: group.count })),
      liveStats: counts(live),
      movieStats: counts(movies),
      liveSamples: live.slice(0, 8).map((item) => ({
        name: item.name.slice(0, 50),
        group: item.groupName.slice(0, 30),
        shape: item.streamUrl ? maskedShape(item.streamUrl) : null,
        containerExt: item.containerExt,
        tvgId: item.tvgId,
        hasLogo: Boolean(item.logo),
        ua: item.httpUserAgent ? item.httpUserAgent.slice(0, 30) : '',
        ref: item.httpReferrer ? item.httpReferrer.slice(0, 40) : '',
      })),
      resolve: { types: resolveTypes, lives: resolveLives, errors: resolveErrors, samples: resolvedSamples },
      probes,
    };

    await fetch('http://127.0.0.1:8787/__diag', {
      method: 'POST',
      mode: 'no-cors',
      body: JSON.stringify(report),
    });
  } catch (error) {
    try {
      await fetch('http://127.0.0.1:8787/__diag', {
        method: 'POST',
        mode: 'no-cors',
        body: JSON.stringify({ error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }),
      });
    } catch {
      // ignorar
    }
  }
}
