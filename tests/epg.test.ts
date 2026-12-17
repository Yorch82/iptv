import 'fake-indexeddb/auto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/data/db/database';
import {
  XmltvStreamParser,
  decodeXmlEntities,
  parseXmltvDate,
  type XmltvProgramme,
} from '../src/data/parsers/xmltv';
import {
  epgProgressPercent,
  normalizeEpgChannelId,
  pickHeaderEpgUrl,
} from '../src/domain/epg';
import { EMPTY_COUNTS, type ListRecord } from '../src/domain/models';
import { runEpgJob } from '../src/services/epg/epgEngine';
import {
  getNowNextForChannels,
  pickNowNext,
} from '../src/services/epg/epgQueries';
import type { EpgJob, EpgProgress } from '../src/services/epg/types';

const NOW_MS = Date.UTC(2026, 11, 17, 20, 0, 0);

async function resetDb(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
}

async function seedList(id = 'list-1'): Promise<void> {
  const now = '2026-01-01T00:00:00.000Z';
  const record: ListRecord = {
    id,
    name: `Lista ${id}`,
    sourceType: 'm3u-url',
    sourceMeta: { displayHost: 'lista.example' },
    secretRef: null,
    activeGeneration: 'gen-1',
    counts: { ...EMPTY_COUNTS },
    createdAt: now,
    updatedAt: now,
    lastUpdated: now,
    lastError: null,
  };
  await db.lists.put(record);
}

function xmltvDateUtc(ms: number): string {
  const d = new Date(ms);
  const p = (value: number) => String(value).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`;
}

interface ProgrammeInput {
  channel: string;
  start: number;
  stop: number;
  title?: string;
  desc?: string;
  category?: string;
  lang?: string;
}

function buildXmltv(programmes: ProgrammeInput[], channels: Array<[string, string]> = []): string {
  const channelXml = channels
    .map(([id, name]) => `<channel id="${id}"><display-name>${name}</display-name></channel>`)
    .join('\n');
  const programmeXml = programmes
    .map((p) => {
      const lang = p.lang ? ` lang="${p.lang}"` : '';
      return (
        `<programme start="${xmltvDateUtc(p.start)}" stop="${xmltvDateUtc(p.stop)}" channel="${p.channel}">` +
        (p.title !== undefined ? `<title${lang}>${p.title}</title>` : '') +
        (p.desc ? `<desc${lang}>${p.desc}</desc>` : '') +
        (p.category ? `<category${lang}>${p.category}</category>` : '') +
        `</programme>`
      );
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tv>\n${channelXml}\n${programmeXml}\n</tv>`;
}

function xmlResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8', ...headers },
  });
}

const HOUR = 60 * 60 * 1000;

// -----------------------------------------------------------------------------
// Fechas y entidades
// -----------------------------------------------------------------------------

describe('utilidades XMLTV', () => {
  it('convierte fechas XMLTV con y sin zona horaria', () => {
    expect(parseXmltvDate('20261217200000 +0000')).toBe(Date.UTC(2026, 11, 17, 20, 0, 0));
    expect(parseXmltvDate('20261217200000 +0100')).toBe(Date.UTC(2026, 11, 17, 19, 0, 0));
    expect(parseXmltvDate('20261217200000+0100')).toBe(Date.UTC(2026, 11, 17, 19, 0, 0));
    expect(parseXmltvDate('20261217200000 -0530')).toBe(Date.UTC(2026, 11, 18, 1, 30, 0));
    expect(parseXmltvDate('202612172000 +0000')).toBe(Date.UTC(2026, 11, 17, 20, 0, 0));
    expect(parseXmltvDate(' 20261217200000 ')).toBe(Date.UTC(2026, 11, 17, 20, 0, 0));
  });

  it('rechaza fechas inválidas', () => {
    expect(parseXmltvDate('')).toBeNull();
    expect(parseXmltvDate('mañana')).toBeNull();
    expect(parseXmltvDate('20261301200000 +0000')).toBeNull();
    expect(parseXmltvDate('20260231200000 +0000')).toBeNull();
    expect(parseXmltvDate('20261217250000 +0000')).toBeNull();
    expect(parseXmltvDate('20261217200000 +9900')).toBeNull();
  });

  it('decodifica entidades XML y conserva las desconocidas', () => {
    expect(decodeXmlEntities('A &amp; B &lt; C &gt; D &quot;x&quot; &apos;y&apos;')).toBe(
      'A & B < C > D "x" \'y\'',
    );
    expect(decodeXmlEntities('&#233; &#x1F3AC; &nbsp;')).toBe('é 🎬 &nbsp;');
  });

  it('extrae la URL de guía de la cabecera M3U y normaliza canales', () => {
    expect(pickHeaderEpgUrl({ 'x-tvg-url': 'http://epg.example/guia.xml' })).toBe(
      'http://epg.example/guia.xml',
    );
    expect(
      pickHeaderEpgUrl({ 'x-tvg-url': 'no-es-url, https://epg.example/otra.xml , http://tercera' }),
    ).toBe('https://epg.example/otra.xml');
    expect(pickHeaderEpgUrl({ 'url-tvg': 'http://epg.example/url-tvg.xml' })).toBe(
      'http://epg.example/url-tvg.xml',
    );
    expect(pickHeaderEpgUrl({})).toBeNull();
    expect(pickHeaderEpgUrl({ 'x-tvg-url': 'ftp://no-valida' })).toBeNull();

    expect(normalizeEpgChannelId('  Canal.Uno.HD ')).toBe('canal.uno.hd');
  });

  it('calcula el porcentaje transcurrido de un programa', () => {
    expect(epgProgressPercent(100, 200, 150)).toBe(50);
    expect(epgProgressPercent(100, 200, 50)).toBe(0);
    expect(epgProgressPercent(100, 200, 400)).toBe(100);
    expect(epgProgressPercent(100, 100, 120)).toBe(0);
  });
});

// -----------------------------------------------------------------------------
// Parser XMLTV en streaming
// -----------------------------------------------------------------------------

const PARSER_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<tv generator-info-name="test">
  <channel id="Canal.Uno"><display-name>Canal Uno</display-name></channel>
  <programme start="20261217190000 +0000" stop="20261217210000 +0000" channel="Canal.Uno">
    <title lang="en">Evening news</title>
    <title lang="es">Informativo &amp; debate</title>
    <desc lang="es"><![CDATA[Resumen <b>del día</b> & análisis]]></desc>
    <category lang="es">Noticias</category>
  </programme>
  <programme channel='canal.dos' start='20261217200000 +0000' stop='20261217213000 +0000'>
    <title>Cine <![CDATA[&]]> palomitas</title>
    <desc>Una película &lt;clásica&gt;.</desc>
  </programme>
  <programme start="20261217170000 +0000" stop="20261217173000 +0000" channel="antiguo">
    <title>Programa pasado</title>
  </programme>
  <programme start="20261220200000 +0000" stop="20261220210000 +0000" channel="lejano">
    <title>Programa lejano</title>
  </programme>
  <programme start="20261217210000 +0000" stop="20261217220000 +0000" channel="sin-titulo"></programme>
  <!-- Programa roto: sin cierre antes de la siguiente apertura -->
  <programme start="20261217210000 +0000" stop="20261217220000 +0000" channel="roto">
    <title>Sin cierre</title>
  <programme start="20261217210000 +0000" stop="20261217200000 +0000" channel="invertido">
    <title>Fin antes que inicio</title>
  </programme>
  <programme start="20261217220000 +0000" stop="20261217230000 +0000" channel="vacio"/>
</tv>`;

describe('parser XMLTV en streaming', () => {
  const windowStart = Date.UTC(2026, 11, 17, 18, 0, 0);
  const windowEnd = Date.UTC(2026, 11, 19, 20, 0, 0);

  it('extrae programas, prefiiere título en español, decodifica entidades y respeta CDATA', () => {
    const parser = new XmltvStreamParser({ windowStart, windowEnd });
    const programmes = [...parser.push(PARSER_SAMPLE), ...parser.finish()];

    // Se descartan: pasado, lejano, roto sin cierre, invertido (fin < inicio) y autocerrado.
    expect(programmes.map((p) => p.channelId)).toEqual(['canal.uno', 'canal.dos', 'sin-titulo']);
    const [uno, dos, sinTitulo] = programmes;
    expect(uno).toMatchObject({
      channelId: 'canal.uno',
      start: Date.UTC(2026, 11, 17, 19, 0, 0),
      end: Date.UTC(2026, 11, 17, 21, 0, 0),
      title: 'Informativo & debate',
      description: 'Resumen <b>del día</b> & análisis',
      category: 'Noticias',
    });
    expect(dos).toMatchObject({
      channelId: 'canal.dos',
      title: 'Cine & palomitas',
      description: 'Una película <clásica>.',
    });
    expect(dos.category).toBe('');
    expect(sinTitulo.title).toBe('(Sin título)');
  });

  it('produce el mismo resultado con trozos arbitrarios (incluidas etiquetas partidas)', () => {
    const whole = new XmltvStreamParser({ windowStart, windowEnd });
    const expected = [...whole.push(PARSER_SAMPLE), ...whole.finish()];

    for (const chunkSize of [1, 3, 7, 64, 511]) {
      const parser = new XmltvStreamParser({ windowStart, windowEnd });
      const collected: XmltvProgramme[] = [];
      for (let i = 0; i < PARSER_SAMPLE.length; i += chunkSize) {
        collected.push(...parser.push(PARSER_SAMPLE.slice(i, i + chunkSize)));
      }
      collected.push(...parser.finish());
      expect(collected, `tamaño de trozo ${chunkSize}`).toEqual(expected);
    }
  });

  it('ignora contenido que no es XMLTV y tolera basura antes del primer programa', () => {
    const parser = new XmltvStreamParser();
    expect(parser.push('<html><body>No es una guía</body></html>')).toEqual([]);
    expect(parser.push('texto suelto <programmex>ignorar</programmex>')).toEqual([]);
    const out = parser.push(
      '<programme start="20261217200000 +0000" stop="20261217210000 +0000" channel="x"><title>Hola</title></programme>',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.title).toBe('Hola');
    expect(parser.finish()).toEqual([]);
    expect(() => parser.push('más')).toThrow();
  });
});

// -----------------------------------------------------------------------------
// Selección ahora / siguiente
// -----------------------------------------------------------------------------

function makeProgram(start: number, end: number, title: string) {
  return {
    id: `list-1|${start}|ch`,
    listId: 'list-1',
    runId: 'run',
    channelId: 'ch',
    start,
    end,
    title,
    desc: '',
    category: '',
  };
}

describe('selección de programa actual y siguiente', () => {
  const base = Date.UTC(2026, 11, 17, 10, 0, 0);

  it('elige el programa en emisión y el siguiente', () => {
    const rows = [
      makeProgram(base, base + HOUR, 'A'),
      makeProgram(base + HOUR, base + 2 * HOUR, 'B'),
      makeProgram(base + 2 * HOUR, base + 3 * HOUR, 'C'),
    ];
    const midB = pickNowNext(rows, base + HOUR + 30 * 60_000);
    expect(midB.now?.title).toBe('B');
    expect(midB.next?.title).toBe('C');

    // En el instante exacto del cambio, el anterior ya terminó y empieza el nuevo.
    const atBoundary = pickNowNext(rows, base + HOUR);
    expect(atBoundary.now?.title).toBe('B');
    expect(atBoundary.next?.title).toBe('C');
  });

  it('devuelve siguiente aunque no haya programa en emisión (hueco) y null sin datos', () => {
    const rows = [
      makeProgram(base, base + HOUR, 'A'),
      makeProgram(base + 3 * HOUR, base + 4 * HOUR, 'D'),
    ];
    const inGap = pickNowNext(rows, base + 2 * HOUR);
    expect(inGap.now).toBeNull();
    expect(inGap.next?.title).toBe('D');

    expect(pickNowNext([], base)).toEqual({ now: null, next: null });
    expect(pickNowNext(rows, base + 10 * HOUR)).toEqual({ now: null, next: null });
  });
});

// -----------------------------------------------------------------------------
// Motor EPG (worker) con IndexedDB simulada
// -----------------------------------------------------------------------------

function makeJob(overrides: Partial<EpgJob> = {}): EpgJob {
  return {
    jobId: 'job-1',
    runId: 'run-1',
    listId: 'list-1',
    url: 'http://epg.example/guia.xml',
    sourceHost: 'epg.example',
    ...overrides,
  };
}

describe('motor de descarga de guía XMLTV', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('descarga a través del proxy, filtra por ventana, guarda programas y actualiza metadatos', async () => {
    await seedList();
    const xml = buildXmltv(
      [
        { channel: 'Canal.Uno', start: NOW_MS - 3 * HOUR, stop: NOW_MS - 2.5 * HOUR, title: 'Pasado' },
        {
          channel: 'Canal.Uno',
          start: NOW_MS - HOUR,
          stop: NOW_MS + HOUR,
          title: 'Programa actual',
          desc: 'Descripción actual',
          category: 'Cine',
        },
        { channel: 'Canal.Uno', start: NOW_MS + HOUR, stop: NOW_MS + 2.5 * HOUR, title: 'Programa siguiente' },
        { channel: 'Canal.Dos', start: NOW_MS, stop: NOW_MS + 2 * HOUR, title: 'Otro canal' },
        { channel: 'Canal.Uno', start: NOW_MS + 72 * HOUR, stop: NOW_MS + 73 * HOUR, title: 'Demasiado lejos' },
      ],
      [
        ['Canal.Uno', 'Canal Uno'],
        ['Canal.Dos', 'Canal Dos'],
      ],
    );

    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push(String(input));
      expect(init?.method).toBe('GET');
      return xmlResponse(xml);
    };

    const progress: EpgProgress[] = [];
    const job = makeJob({ proxyToken: 'tok123', windowStart: NOW_MS - 2 * HOUR, windowEnd: NOW_MS + 48 * HOUR });
    const result = await runEpgJob(job, (p) => progress.push(p), {
      fetchImpl,
      now: () => new Date(NOW_MS),
      proxyBase: 'http://proxy.local/proxy',
    });

    expect(calls).toHaveLength(1);
    const proxyUrl = new URL(calls[0]!);
    expect(proxyUrl.origin + proxyUrl.pathname).toBe('http://proxy.local/proxy');
    expect(proxyUrl.searchParams.get('url')).toBe('http://epg.example/guia.xml');
    expect(proxyUrl.searchParams.get('mode')).toBe('list');
    expect(proxyUrl.searchParams.get('token')).toBe('tok123');

    expect(result).toMatchObject({ listId: 'list-1', channelCount: 2, programCount: 3 });
    expect(result.bytes).toBeGreaterThan(0);
    expect(progress[0]?.phase).toBe('prepare');
    expect(progress.at(-1)).toMatchObject({ phase: 'done', percent: 100 });

    const rows = await db.epgPrograms.where('listId').equals('list-1').toArray();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.runId === 'run-1')).toBe(true);
    const stored = rows.find((row) => row.title === 'Programa actual');
    expect(stored).toMatchObject({
      channelId: 'canal.uno',
      start: NOW_MS - HOUR,
      end: NOW_MS + HOUR,
      desc: 'Descripción actual',
      category: 'Cine',
    });

    const list = await db.lists.get('list-1');
    expect(list?.epg).toEqual({
      status: 'ok',
      updatedAt: new Date(NOW_MS).toISOString(),
      lastError: null,
      channelCount: 2,
      programCount: 3,
      sourceHost: 'epg.example',
    });

    // Consulta «ahora / siguiente» usando el índice compuesto.
    const map = await getNowNextForChannels('list-1', ['canal.uno', 'canal.dos', 'inexistente'], NOW_MS + 30 * 60_000);
    expect(map.get('canal.uno')?.now?.title).toBe('Programa actual');
    expect(map.get('canal.uno')?.next?.title).toBe('Programa siguiente');
    expect(map.get('canal.dos')?.now?.title).toBe('Otro canal');
    expect(map.get('canal.dos')?.next).toBeNull();
    expect(map.has('inexistente')).toBe(false);
  });

  it('reemplaza la guía anterior al completar una nueva descarga', async () => {
    await seedList();
    const firstXml = buildXmltv([
      { channel: 'c1', start: NOW_MS - 30 * 60_000, stop: NOW_MS + 30 * 60_000, title: 'Antiguo 1' },
      { channel: 'c1', start: NOW_MS + 30 * 60_000, stop: NOW_MS + 90 * 60_000, title: 'Antiguo 2' },
    ]);
    await runEpgJob(makeJob(), () => undefined, {
      fetchImpl: async () => xmlResponse(firstXml),
      now: () => new Date(NOW_MS),
    });
    expect(await db.epgPrograms.count()).toBe(2);

    const secondXml = buildXmltv([
      { channel: 'c1', start: NOW_MS - 10 * 60_000, stop: NOW_MS + 40 * 60_000, title: 'Nuevo 1' },
      { channel: 'c2', start: NOW_MS, stop: NOW_MS + HOUR, title: 'Nuevo 2' },
      { channel: 'c2', start: NOW_MS + HOUR, stop: NOW_MS + 2 * HOUR, title: 'Nuevo 3' },
    ]);
    const result = await runEpgJob(makeJob({ jobId: 'job-2', runId: 'run-2' }), () => undefined, {
      fetchImpl: async () => xmlResponse(secondXml),
      now: () => new Date(NOW_MS),
    });
    expect(result).toMatchObject({ channelCount: 2, programCount: 3 });

    const rows = await db.epgPrograms.where('listId').equals('list-1').toArray();
    expect(rows.map((row) => row.title).sort()).toEqual(['Nuevo 1', 'Nuevo 2', 'Nuevo 3']);
    expect(rows.every((row) => row.runId === 'run-2')).toBe(true);
    expect((await db.lists.get('list-1'))?.epg?.programCount).toBe(3);
  });

  it('conserva la guía anterior si la nueva descarga falla y registra el error', async () => {
    await seedList();
    const goodXml = buildXmltv([
      { channel: 'c1', start: NOW_MS - 30 * 60_000, stop: NOW_MS + 30 * 60_000, title: 'Válido' },
    ]);
    await runEpgJob(makeJob(), () => undefined, {
      fetchImpl: async () => xmlResponse(goodXml),
      now: () => new Date(NOW_MS),
    });
    const before = await db.lists.get('list-1');

    // Respuesta HTML (no es XMLTV) → error de formato sin tocar los datos buenos.
    await expect(
      runEpgJob(makeJob({ jobId: 'job-2', runId: 'run-2' }), () => undefined, {
        fetchImpl: async () =>
          xmlResponse('<html><body>Esto no es una guía</body></html>', {
            'content-type': 'text/html; charset=utf-8',
          }),
        now: () => new Date(NOW_MS + 5 * 60_000),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_FORMAT' });

    expect(await db.epgPrograms.where('listId').equals('list-1').count()).toBe(1);
    const after = await db.lists.get('list-1');
    expect(after?.epg?.status).toBe('ok');
    expect(after?.epg?.updatedAt).toBe(before?.epg?.updatedAt);
    expect(after?.epg?.programCount).toBe(1);
    expect(after?.epg?.lastError).toMatchObject({
      code: 'INVALID_FORMAT',
      at: new Date(NOW_MS + 5 * 60_000).toISOString(),
    });

    // Error HTTP del origen → se conserva igualmente la guía anterior.
    await expect(
      runEpgJob(makeJob({ jobId: 'job-3', runId: 'run-3' }), () => undefined, {
        fetchImpl: async () => new Response('error', { status: 500 }),
        now: () => new Date(NOW_MS + 6 * 60_000),
      }),
    ).rejects.toMatchObject({ code: 'HTTP', status: 500 });
    expect(await db.epgPrograms.where('listId').equals('list-1').count()).toBe(1);
    expect((await db.lists.get('list-1'))?.epg?.lastError?.code).toBe('HTTP');
  });

  it('marca error si la guía no contiene programas en la ventana o la lista no existe', async () => {
    await seedList();
    const emptyXml = buildXmltv([
      { channel: 'c1', start: NOW_MS - 5 * HOUR, stop: NOW_MS - 4 * HOUR, title: 'Muy antiguo' },
    ]);
    await expect(
      runEpgJob(makeJob(), () => undefined, {
        fetchImpl: async () => xmlResponse(emptyXml),
        now: () => new Date(NOW_MS),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_FORMAT' });
    expect(await db.epgPrograms.count()).toBe(0);
    const list = await db.lists.get('list-1');
    expect(list?.epg).toMatchObject({ status: 'error', updatedAt: null, channelCount: 0, programCount: 0 });
    expect(list?.epg?.lastError?.code).toBe('INVALID_FORMAT');

    await expect(
      runEpgJob(makeJob({ listId: 'no-existe' }), () => undefined, {
        fetchImpl: async () => xmlResponse(emptyXml),
        now: () => new Date(NOW_MS),
      }),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('persiste en lotes pequeños sin perder programas', async () => {
    await seedList();
    const programmes: ProgrammeInput[] = [];
    for (let i = 0; i < 7; i += 1) {
      programmes.push({
        channel: `c${i % 3}`,
        start: NOW_MS + i * 30 * 60_000,
        stop: NOW_MS + (i + 1) * 30 * 60_000,
        title: `Programa ${i}`,
      });
    }
    const result = await runEpgJob(makeJob(), () => undefined, {
      fetchImpl: async () => xmlResponse(buildXmltv(programmes)),
      now: () => new Date(NOW_MS),
      batchSize: 2,
    });
    expect(result.programCount).toBe(7);
    expect(await db.epgPrograms.count()).toBe(7);
  });
});
