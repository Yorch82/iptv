import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import type { StreamType } from '../../services/playback/streamResolver';

export interface MediaTrack {
  index: number;
  label: string;
  lang?: string;
  selected: boolean;
}

export type EngineErrorCode = 'NETWORK' | 'TIMEOUT' | 'MEDIA' | 'UNSUPPORTED' | 'UNKNOWN';

export class PlayerEngineError extends Error {
  readonly code: EngineErrorCode;
  readonly status?: number;

  constructor(code: EngineErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'PlayerEngineError';
    this.code = code;
    this.status = status;
  }
}

export interface EngineEvents {
  /** El motor ya puede reproducir (manifest parseado / metadatos listos). */
  onReady: () => void;
  /** Fallo irrecuperable para este intento; el reproductor decidirá si reintenta. */
  onFatalError: (error: PlayerEngineError) => void;
  /** Recuperación interna en curso (hls.js). */
  onRecovering?: () => void;
  /** Cambiaron las pistas de audio o subtítulos. */
  onTracksChanged?: () => void;
}

export interface PlayerEngine {
  readonly kind: StreamType;
  load: () => void;
  play: () => Promise<void>;
  destroy: () => void;
  getAudioTracks: () => MediaTrack[];
  selectAudioTrack: (index: number) => void;
  getSubtitleTracks: () => MediaTrack[];
  selectSubtitleTrack: (index: number) => void;
}

export interface CreateEngineParams {
  video: HTMLVideoElement;
  url: string;
  type: StreamType;
  isLive: boolean;
  events: EngineEvents;
}

function mapHlsFatal(type: string, status: number | undefined): PlayerEngineError {
  if (type === Hls.ErrorTypes.NETWORK_ERROR) {
    if (status === 404) {
      return new PlayerEngineError('NETWORK', 'El stream no está disponible (HTTP 404).', status);
    }
    if (status === 403) {
      return new PlayerEngineError('NETWORK', 'El servidor rechazó el acceso al stream (HTTP 403).', status);
    }
    if (status === 504 || status === 408) {
      return new PlayerEngineError('TIMEOUT', 'El servidor del stream tardó demasiado en responder.', status);
    }
    if (status) {
      return new PlayerEngineError('NETWORK', `No se pudo cargar el stream (HTTP ${status}).`, status);
    }
    return new PlayerEngineError('NETWORK', 'No se pudo conectar con el servidor del stream.');
  }
  if (type === Hls.ErrorTypes.MEDIA_ERROR) {
    return new PlayerEngineError(
      'MEDIA',
      'El formato o el códec del stream no es compatible con el navegador.',
    );
  }
  return new PlayerEngineError('UNKNOWN', 'No se pudo reproducir el stream.');
}

/** HLS con hls.js: recuperación interna de red/medios y selección de pistas. */
class HlsEngine implements PlayerEngine {
  readonly kind: StreamType = 'hls';
  private hls: Hls | null = null;
  private destroyed = false;
  private networkRetries = 0;
  private mediaRetries = 0;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly events: EngineEvents,
  ) {}

  load(): void {
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 90,
      maxBufferLength: 30,
      manifestLoadingTimeOut: 20_000,
      manifestLoadingMaxRetry: 0,
      levelLoadingTimeOut: 20_000,
      levelLoadingMaxRetry: 0,
      fragLoadingTimeOut: 30_000,
      fragLoadingMaxRetry: 0,
      startLevel: -1,
      capLevelToPlayerSize: true,
    });
    hls.subtitleDisplay = true;
    this.hls = hls;

    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      if (this.destroyed) return;
      hls.loadSource(this.url);
    });

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (this.destroyed) return;
      hls.subtitleDisplay = true;
      hls.subtitleTrack = -1;
      this.events.onTracksChanged?.();
      this.events.onReady();
    });

    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      if (!this.destroyed) this.events.onTracksChanged?.();
    });
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      if (!this.destroyed) this.events.onTracksChanged?.();
    });
    hls.on(Hls.Events.FRAG_LOADED, () => {
      this.networkRetries = 0;
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (this.destroyed || !data.fatal) return;
      const response = (data as { response?: { code?: number } }).response;
      const status = typeof response?.code === 'number' ? response.code : undefined;

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && this.networkRetries < 1) {
        this.networkRetries += 1;
        this.events.onRecovering?.();
        hls.startLoad();
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && this.mediaRetries < 2) {
        this.mediaRetries += 1;
        this.events.onRecovering?.();
        hls.recoverMediaError();
        return;
      }
      this.events.onFatalError(mapHlsFatal(data.type, status));
    });

    hls.attachMedia(this.video);
  }

  play(): Promise<void> {
    return this.video.play();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const hls = this.hls;
    this.hls = null;
    if (hls) {
      try {
        hls.stopLoad();
        hls.detachMedia();
        hls.destroy();
      } catch {
        // El motor ya estaba destruido.
      }
    }
  }

  getAudioTracks(): MediaTrack[] {
    const hls = this.hls;
    if (!hls) return [];
    return hls.audioTracks.map((track, index) => ({
      index,
      label: track.name || track.lang || `Pista ${index + 1}`,
      lang: track.lang,
      selected: index === hls.audioTrack || (hls.audioTrack === -1 && index === 0),
    }));
  }

  selectAudioTrack(index: number): void {
    const hls = this.hls;
    if (!hls || index < 0 || index >= hls.audioTracks.length) return;
    hls.audioTrack = index;
    this.events.onTracksChanged?.();
  }

  getSubtitleTracks(): MediaTrack[] {
    const hls = this.hls;
    if (!hls) return [];
    return hls.subtitleTracks.map((track, index) => ({
      index,
      label: track.name || track.lang || `Subtítulos ${index + 1}`,
      lang: track.lang,
      selected: index === hls.subtitleTrack,
    }));
  }

  selectSubtitleTrack(index: number): void {
    const hls = this.hls;
    if (!hls) return;
    hls.subtitleDisplay = index >= 0;
    hls.subtitleTrack = index;
    this.events.onTracksChanged?.();
  }
}

function mapMpegtsError(errorType: string, detail: string): PlayerEngineError {
  if (errorType === mpegts.ErrorTypes.NETWORK_ERROR) {
    if (detail === mpegts.ErrorDetails.NETWORK_TIMEOUT) {
      return new PlayerEngineError('TIMEOUT', 'El servidor del stream tardó demasiado en responder.');
    }
    if (detail === mpegts.ErrorDetails.NETWORK_STATUS_CODE_INVALID) {
      return new PlayerEngineError('NETWORK', 'El stream no está disponible (el servidor devolvió un error).');
    }
    return new PlayerEngineError('NETWORK', 'No se pudo conectar con el servidor del stream.');
  }
  if (errorType === mpegts.ErrorTypes.MEDIA_ERROR) {
    return new PlayerEngineError(
      'MEDIA',
      'El formato o el códec del stream MPEG-TS no es compatible con el navegador.',
    );
  }
  return new PlayerEngineError('UNKNOWN', 'No se pudo reproducir el stream MPEG-TS.');
}

/** MPEG-TS sobre HTTP con mpegts.js (MSE). */
class MpegtsEngine implements PlayerEngine {
  readonly kind: StreamType = 'mpegts';
  private player: ReturnType<typeof mpegts.createPlayer> | null = null;
  private destroyed = false;
  private readyTimer: number | null = null;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly isLive: boolean,
    private readonly events: EngineEvents,
  ) {}

  load(): void {
    let player: ReturnType<typeof mpegts.createPlayer>;
    try {
      player = mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive: this.isLive,
          url: this.url,
          cors: false,
        },
        {
          enableWorker: true,
          enableStashBuffer: !this.isLive,
          stashInitialSize: 256,
          isLive: this.isLive,
          lazyLoad: !this.isLive,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 60,
          autoCleanupMinBackwardDuration: 30,
        },
      );
    } catch {
      queueMicrotask(() =>
        this.events.onFatalError(
          new PlayerEngineError('UNKNOWN', 'No se pudo inicializar el reproductor MPEG-TS.'),
        ),
      );
      return;
    }
    this.player = player;

    let ready = false;
    const fireReady = (): void => {
      if (this.destroyed || ready) return;
      ready = true;
      this.events.onReady();
    };

    player.on(mpegts.Events.ERROR, (errorType: string, errorDetail: string) => {
      if (this.destroyed) return;
      this.events.onFatalError(mapMpegtsError(errorType, errorDetail));
    });
    player.on(mpegts.Events.MEDIA_INFO, fireReady);
    player.on(mpegts.Events.LOADING_COMPLETE, fireReady);

    try {
      player.attachMediaElement(this.video);
      player.load();
    } catch {
      if (!this.destroyed) {
        this.events.onFatalError(
          new PlayerEngineError('UNKNOWN', 'No se pudo cargar el stream MPEG-TS.'),
        );
      }
      return;
    }

    // Si el flujo tarda en reportar MEDIA_INFO, no bloqueamos la UI: play() arrancará en cuanto lleguen datos.
    this.readyTimer = window.setTimeout(fireReady, 900);
  }

  play(): Promise<void> {
    return this.video.play();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.readyTimer !== null) {
      window.clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    const player = this.player;
    this.player = null;
    if (player) {
      try {
        player.pause();
        player.unload();
        player.detachMediaElement();
        player.destroy();
      } catch {
        // El motor ya estaba destruido.
      }
    }
  }

  getAudioTracks(): MediaTrack[] {
    // mpegts.js no expone selección de pistas de audio.
    return [];
  }

  selectAudioTrack(): void {
    // No disponible en este motor.
  }

  getSubtitleTracks(): MediaTrack[] {
    return [];
  }

  selectSubtitleTrack(): void {
    // No disponible en este motor.
  }
}

interface NativeAudioTrackList {
  length: number;
  [index: number]: { enabled?: boolean; label?: string; language?: string };
}

/** Vídeo nativo del navegador: MP4, WebM, MKV si el navegador lo admite o HLS nativo (Safari). */
class NativeEngine implements PlayerEngine {
  private destroyed = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    readonly kind: StreamType,
    private readonly events: EngineEvents,
  ) {}

  private readonly handleLoaded = (): void => {
    if (this.destroyed) return;
    this.events.onTracksChanged?.();
    this.events.onReady();
  };

  private readonly handleError = (): void => {
    if (this.destroyed) return;
    const error = this.video.error;
    if (!error || error.code === MediaError.MEDIA_ERR_ABORTED) return;

    if (error.code === MediaError.MEDIA_ERR_NETWORK) {
      this.events.onFatalError(
        new PlayerEngineError('NETWORK', 'Se perdió la conexión con el servidor del stream.'),
      );
    } else if (error.code === MediaError.MEDIA_ERR_DECODE) {
      this.events.onFatalError(
        new PlayerEngineError(
          'MEDIA',
          'El navegador no pudo decodificar el vídeo o el audio de este stream.',
        ),
      );
    } else if (error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
      this.events.onFatalError(
        new PlayerEngineError('UNSUPPORTED', 'El navegador no admite este formato o códec.'),
      );
    } else {
      this.events.onFatalError(new PlayerEngineError('UNKNOWN', 'No se pudo reproducir el stream.'));
    }
  };

  load(): void {
    this.video.addEventListener('loadedmetadata', this.handleLoaded);
    this.video.addEventListener('error', this.handleError);
    this.video.src = this.url;
    this.video.load();
  }

  play(): Promise<void> {
    return this.video.play();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.video.removeEventListener('loadedmetadata', this.handleLoaded);
    this.video.removeEventListener('error', this.handleError);
    this.video.removeAttribute('src');
    try {
      this.video.load();
    } catch {
      // ignorar
    }
  }

  private audioTrackList(): NativeAudioTrackList | null {
    const list = (this.video as HTMLVideoElement & { audioTracks?: NativeAudioTrackList }).audioTracks;
    return list && list.length > 0 ? list : null;
  }

  getAudioTracks(): MediaTrack[] {
    const list = this.audioTrackList();
    if (!list || list.length <= 1) return [];
    return Array.from({ length: list.length }, (_, index) => ({
      index,
      label: list[index]?.label || list[index]?.language || `Pista ${index + 1}`,
      lang: list[index]?.language,
      selected: Boolean(list[index]?.enabled),
    }));
  }

  selectAudioTrack(index: number): void {
    const list = this.audioTrackList();
    if (!list) return;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i]) list[i]!.enabled = i === index;
    }
    this.events.onTracksChanged?.();
  }

  private subtitleEntries(): Array<{ textTrack: TextTrack; listIndex: number }> {
    const tracks = this.video.textTracks;
    const entries: Array<{ textTrack: TextTrack; listIndex: number }> = [];
    for (let i = 0; i < tracks.length; i += 1) {
      const track = tracks[i];
      if (track && (track.kind === 'subtitles' || track.kind === 'captions')) {
        entries.push({ textTrack: track, listIndex: i });
      }
    }
    return entries;
  }

  getSubtitleTracks(): MediaTrack[] {
    return this.subtitleEntries().map(({ textTrack, listIndex }) => ({
      index: listIndex,
      label: textTrack.label || textTrack.language || `Subtítulos ${listIndex + 1}`,
      lang: textTrack.language,
      selected: textTrack.mode === 'showing',
    }));
  }

  selectSubtitleTrack(index: number): void {
    const tracks = this.video.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      const track = tracks[i];
      if (!track) continue;
      if (track.kind !== 'subtitles' && track.kind !== 'captions') continue;
      track.mode = index >= 0 && i === index ? 'showing' : 'disabled';
    }
    this.events.onTracksChanged?.();
  }
}

class FailingEngine implements PlayerEngine {
  private destroyed = false;

  constructor(
    readonly kind: StreamType,
    private readonly events: EngineEvents,
    private readonly error: PlayerEngineError,
  ) {}

  load(): void {
    queueMicrotask(() => {
      if (!this.destroyed) this.events.onFatalError(this.error);
    });
  }

  play(): Promise<void> {
    return Promise.resolve();
  }

  destroy(): void {
    this.destroyed = true;
  }

  getAudioTracks(): MediaTrack[] {
    return [];
  }

  selectAudioTrack(): void {
    // sin pistas
  }

  getSubtitleTracks(): MediaTrack[] {
    return [];
  }

  selectSubtitleTrack(): void {
    // sin pistas
  }
}

/** Crea el motor adecuado según el tipo de stream detectado. */
export function createPlayerEngine(params: CreateEngineParams): PlayerEngine {
  const { video, url, type, isLive, events } = params;

  if (type === 'hls') {
    if (Hls.isSupported()) return new HlsEngine(video, url, events);
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      return new NativeEngine(video, url, 'hls', events);
    }
    return new FailingEngine(
      'hls',
      events,
      new PlayerEngineError('UNSUPPORTED', 'Tu navegador no soporta la reproducción HLS.'),
    );
  }

  if (type === 'mpegts') {
    if (!mpegts.isSupported()) {
      return new FailingEngine(
        'mpegts',
        events,
        new PlayerEngineError(
          'UNSUPPORTED',
          'Tu navegador no soporta la reproducción MPEG-TS (Media Source Extensions).',
        ),
      );
    }
    return new MpegtsEngine(video, url, isLive, events);
  }

  return new NativeEngine(video, url, 'native', events);
}
