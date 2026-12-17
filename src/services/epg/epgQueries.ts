import { db } from '../../data/db/database';
import type { EpgProgramRecord } from '../../domain/models';

export interface NowNext {
  now: EpgProgramRecord | null;
  next: EpgProgramRecord | null;
}

const LOOKBACK_MS = 12 * 60 * 60 * 1000;
const LOOKAHEAD_MS = 12 * 60 * 60 * 1000;

/** Elige el programa en emisión y el siguiente a partir de una lista de programas. */
export function pickNowNext(rows: EpgProgramRecord[], nowMs: number): NowNext {
  const sorted = [...rows].sort((a, b) => a.start - b.start || a.end - b.end);
  let now: EpgProgramRecord | null = null;
  for (const program of sorted) {
    if (program.start <= nowMs && program.end > nowMs) {
      now = program;
      break;
    }
  }
  const threshold = now ? now.end : nowMs;
  let next: EpgProgramRecord | null = null;
  for (const program of sorted) {
    if (program.start >= threshold && program.start > nowMs) {
      next = program;
      break;
    }
  }
  return { now, next };
}

export async function getNowNextForChannel(
  listId: string,
  channelId: string,
  nowMs: number,
): Promise<NowNext> {
  const rows = await db.epgPrograms
    .where('[listId+channelId+start]')
    .between(
      [listId, channelId, nowMs - LOOKBACK_MS],
      [listId, channelId, nowMs + LOOKAHEAD_MS],
      true,
      true,
    )
    .toArray();
  return pickNowNext(rows, nowMs);
}

/** Consulta «ahora / siguiente» para varios canales de una lista. Omite canales sin datos. */
export async function getNowNextForChannels(
  listId: string,
  channelIds: string[],
  nowMs: number,
): Promise<Map<string, NowNext>> {
  const result = new Map<string, NowNext>();
  await Promise.all(
    channelIds.map(async (channelId) => {
      const value = await getNowNextForChannel(listId, channelId, nowMs);
      if (value.now || value.next) result.set(channelId, value);
    }),
  );
  return result;
}
