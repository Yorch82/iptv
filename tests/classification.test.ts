import { describe, expect, it } from 'vitest';
import {
  classifyEntry,
  extractSeriesMatch,
  groupKeyFor,
} from '../src/domain/classification';

describe('clasificación M3U', () => {
  it('clasifica por group-title', () => {
    expect(
      classifyEntry({ name: 'Canal 24', groupTitle: 'Canales | TV en directo', streamUrl: 'http://x/a.ts' }).kind,
    ).toBe('live');
    expect(
      classifyEntry({ name: 'Matrix', groupTitle: 'Películas | Ciencia ficción', streamUrl: 'http://x/a.ts' }).kind,
    ).toBe('movie');
    expect(
      classifyEntry({ name: 'Breaking Bad', groupTitle: 'Series HD', streamUrl: 'http://x/a.ts' }).kind,
    ).toBe('series');
  });

  it('clasifica por patrones de URL (/movie/, /series/, /live/)', () => {
    expect(
      classifyEntry({ name: 'Matrix', groupTitle: 'Sin grupo', streamUrl: 'http://host/movie/u/p/123.mp4' }).kind,
    ).toBe('movie');
    expect(
      classifyEntry({ name: 'Breaking Bad', groupTitle: 'Sin grupo', streamUrl: 'http://host/series/u/p/123.mp4' }).kind,
    ).toBe('series');
    expect(
      classifyEntry({ name: 'Canal 5', groupTitle: 'Sin grupo', streamUrl: 'http://host/live/u/p/123.ts' }).kind,
    ).toBe('live');
  });

  it('clasifica por patrón de episodio en el nombre aunque el grupo no lo indique', () => {
    const result = classifyEntry({
      name: 'Mi Serie S01E02 El regreso',
      groupTitle: 'Sin grupo',
      streamUrl: 'http://host/vod/u/p/123.mp4',
    });
    expect(result.kind).toBe('series');
    expect(result.series).toEqual({
      seriesTitle: 'Mi Serie',
      season: 1,
      episode: 2,
      episodeTitle: 'El regreso',
    });
  });

  it('detecta películas por año entre paréntesis y calidad', () => {
    expect(
      classifyEntry({ name: 'Clásico (1984)', groupTitle: 'Sin grupo', streamUrl: 'http://host/a.mp4' }).kind,
    ).toBe('movie');
    expect(
      classifyEntry({ name: 'Canal 24 HD', groupTitle: 'Sin grupo', streamUrl: 'http://host/a.ts' }).kind,
    ).toBe('live');
  });

  it('respeta la corrección manual del grupo por encima de la detección', () => {
    const result = classifyEntry(
      { name: 'Matrix (1999)', groupTitle: 'Películas', streamUrl: 'http://host/movie/1.mp4' },
      { overrideKind: 'series' },
    );
    expect(result.kind).toBe('series');
    expect(result.forced).toBe(true);
  });

  it('extrae temporada y episodio en varios formatos', () => {
    expect(extractSeriesMatch('Mi Serie - 1x02 - Piloto')).toMatchObject({
      seriesTitle: 'Mi Serie',
      season: 1,
      episode: 2,
      episodeTitle: 'Piloto',
    });
    expect(extractSeriesMatch('Otra Serie T02E10 Final')).toMatchObject({
      seriesTitle: 'Otra Serie',
      season: 2,
      episode: 10,
      episodeTitle: 'Final',
    });
    expect(extractSeriesMatch('Tercera Serie Temporada 3 Capítulo 4')).toMatchObject({
      seriesTitle: 'Tercera Serie',
      season: 3,
      episode: 4,
    });
    expect(extractSeriesMatch('Serie (2020) S01E01 1080p')).toMatchObject({
      seriesTitle: 'Serie',
      season: 1,
      episode: 1,
    });
    expect(extractSeriesMatch('Película 1920x1080')).toBeNull();
    expect(extractSeriesMatch('Canal de noticias 24h')).toBeNull();
  });

  it('genera claves de grupo estables sin acentos', () => {
    expect(groupKeyFor('Películas | Acción')).toBe('peliculas-accion');
    expect(groupKeyFor('  SERIES HD  ')).toBe('series-hd');
    expect(groupKeyFor('')).toBe('sin-grupo');
  });
});
