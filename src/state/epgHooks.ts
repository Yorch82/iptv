import { useEffect, useMemo, useState } from 'react';
import { normalizeEpgChannelId } from '../domain/epg';
import { getNowNextForChannels, type NowNext } from '../services/epg/epgQueries';
import { useEpgStore } from './epgStore';

/**
 * Carga «ahora / siguiente» para los canales de una página de Directo.
 * Devuelve un mapa indexado por identificador de canal normalizado.
 */
export function usePageEpg(
  listId: string | null,
  items: Array<{ tvgId: string }>,
  enabled = true,
): Map<string, NowNext> {
  const revision = useEpgStore((state) => state.revision);
  const [map, setMap] = useState<Map<string, NowNext>>(() => new Map());
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 60_000));

  const idsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const item of items) {
      const id = normalizeEpgChannelId(item.tvgId || '');
      if (id) ids.add(id);
    }
    return Array.from(ids).sort().join('\u0001');
  }, [items]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(Math.floor(Date.now() / 60_000)), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!listId || !enabled || !idsKey) {
      setMap((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    let cancelled = false;
    const ids = idsKey.split('\u0001');
    getNowNextForChannels(listId, ids, Date.now())
      .then((result) => {
        if (!cancelled) setMap(result);
      })
      .catch(() => {
        if (!cancelled) setMap(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [listId, enabled, idsKey, revision, tick]);

  return map;
}

/** «Ahora / siguiente» de un único canal (se usa en el reproductor en directo). */
export function useChannelEpg(listId: string | null, tvgId: string | null): NowNext | null {
  const revision = useEpgStore((state) => state.revision);
  const [value, setValue] = useState<NowNext | null>(null);
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 30_000));
  const normalized = normalizeEpgChannelId(tvgId ?? '');

  useEffect(() => {
    const timer = window.setInterval(() => setTick(Math.floor(Date.now() / 30_000)), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!listId || !normalized) {
      setValue(null);
      return;
    }
    let cancelled = false;
    getNowNextForChannels(listId, [normalized], Date.now())
      .then((result) => {
        if (!cancelled) setValue(result.get(normalized) ?? null);
      })
      .catch(() => {
        if (!cancelled) setValue(null);
      });
    return () => {
      cancelled = true;
    };
  }, [listId, normalized, revision, tick]);

  return value;
}
