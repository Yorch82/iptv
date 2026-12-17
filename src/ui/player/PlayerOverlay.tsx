import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  Heart,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scaling,
  SkipBack,
  SkipForward,
  Subtitles,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getAdjacentItem } from '../../data/db/catalogQueries';
import { formatEpgClock, formatEpgRange } from '../../domain/epg';
import { AppError, toAppError } from '../../domain/errors';
import { formatEpisodeCode } from '../../domain/format';
import type {
  CatalogItemRecord,
  EpisodeRecord,
  ListRecord,
  SecretXtream,
  SeriesRecord,
} from '../../domain/models';
import type { HistoryRecord, ProgressRecord } from '../../domain/models';
import {
  favoriteInputFromItem,
  favoriteInputFromSeries,
  recordHistoryAction,
  removeProgressAction,
  saveProgressSilent,
  saveProgressWithNotify,
  toggleFavoriteAction,
} from '../../state/libraryActions';
import { getProgress, isFavorite, libraryRecordId, type FavoriteInput } from '../../services/library/libraryService';
import { getProxyToken } from '../../services/proxyConfig';
import { sniffStreamKind } from '../../services/playback/sniffStream';
import {
  needsStreamSniff,
  resolveStream,
  type PlaybackTarget,
  type ResolvedStream,
} from '../../services/playback/streamResolver';
import { useChannelEpg } from '../../state/epgHooks';
import { readXtreamSecret } from '../../state/listsStore';
import { usePlayerStore, type PlayerLaunch } from '../../state/playerStore';
import { useVaultStore } from '../../state/vaultStore';
import {
  createPlayerEngine,
  PlayerEngineError,
  type MediaTrack,
  type PlayerEngine,
} from './engines';

type AspectMode = 'auto' | '16:9' | '4:3' | '2.35:1' | 'fill';

const ASPECT_OPTIONS: Array<{ value: AspectMode; label: string; ratio?: number }> = [
  { value: 'auto', label: 'Automático' },
  { value: '16:9', label: '16:9', ratio: 16 / 9 },
  { value: '4:3', label: '4:3', ratio: 4 / 3 },
  { value: '2.35:1', label: '2.35:1', ratio: 2.35 },
  { value: 'fill', label: 'Rellenar' },
];

const MAX_AUTO_RETRIES = 3;
const LOAD_TIMEOUT_MS = 20_000;
const CONTROLS_HIDE_MS = 3500;

type SessionStatus = 'resolving' | 'loading' | 'ready' | 'retrying' | 'error';

interface ErrorInfo {
  kind: 'vault' | 'source' | 'playback';
  title: string;
  message: string;
  hint?: string;
}

type SessionMedia =
  | {
      kind: 'live';
      list: ListRecord;
      groupId: string | null;
      groupName: string;
      item: CatalogItemRecord;
    }
  | { kind: 'movie'; list: ListRecord; item: CatalogItemRecord }
  | {
      kind: 'episodes';
      list: ListRecord;
      series: SeriesRecord;
      episodes: EpisodeRecord[];
      index: number;
    };

function createInitialMedia(launch: PlayerLaunch): SessionMedia {
  if (launch.kind === 'live') {
    return {
      kind: 'live',
      list: launch.list,
      groupId: launch.groupId,
      groupName: launch.groupName,
      item: launch.item,
    };
  }
  if (launch.kind === 'movie') {
    return { kind: 'movie', list: launch.list, item: launch.item };
  }
  const episodes = launch.episodes
    .slice()
    .sort((a, b) => a.season - b.season || a.episode - b.episode || a.order - b.order);
  const list = episodes.length > 0 ? episodes : [launch.episode];
  const found = list.findIndex((episode) => episode.id === launch.episode.id);
  return {
    kind: 'episodes',
    list: launch.list,
    series: launch.series,
    episodes: list,
    index: found >= 0 ? found : 0,
  };
}

function favoriteTargetFor(media: SessionMedia): FavoriteInput | null {
  if (media.kind === 'episodes') return favoriteInputFromSeries(media.series);
  return favoriteInputFromItem(media.item);
}

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const total = Math.floor(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function engineLabel(stream: ResolvedStream): string {
  if (stream.type === 'hls') return 'HLS';
  if (stream.type === 'mpegts') return 'MPEG-TS';
  const ext = stream.extension?.toUpperCase();
  return ext ? `Vídeo ${ext}` : 'Vídeo nativo';
}

function buildPlaybackHint(error: PlayerEngineError, stream: ResolvedStream | null): string | undefined {
  const ext = stream?.extension?.toLowerCase();
  if ((error.code === 'UNSUPPORTED' || error.code === 'MEDIA') && ext === 'mkv') {
    return 'Los archivos MKV con códecs como AC-3 o DTS pueden no ser compatibles con el navegador. Prueba con una fuente MP4 o HLS.';
  }
  if (error.code === 'UNSUPPORTED') {
    return stream?.type === 'mpegts'
      ? 'Este navegador no soporta MPEG-TS (Media Source Extensions). Prueba con otro navegador o una fuente HLS/MP4.'
      : 'El navegador no admite este formato o códec. Prueba con otro navegador o con una fuente HLS/MP4.';
  }
  if (error.code === 'NETWORK') {
    return 'Comprueba que el stream siga disponible y que el proxy local esté funcionando.';
  }
  if (error.code === 'TIMEOUT') return 'El servidor del stream no respondió a tiempo.';
  if (error.code === 'MEDIA') return 'El navegador no pudo decodificar el formato o el códec de este stream.';
  return undefined;
}

export function PlayerOverlay() {
  const launch = usePlayerStore((state) => state.launch);
  const sessionId = usePlayerStore((state) => state.sessionId);
  if (!launch) return null;
  return createPortal(<PlayerSession key={sessionId} launch={launch} />, document.body);
}

function PlayerSession({ launch }: { launch: PlayerLaunch }) {
  const closePlayerStore = usePlayerStore((state) => state.close);

  const [media, setMedia] = useState<SessionMedia>(() => createInitialMedia(launch));
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const favoriteTarget = favoriteTargetFor(media);
  const favoriteKey = favoriteTarget?.stableKey ?? null;

  const [resolved, setResolved] = useState<ResolvedStream | null>(null);
  const resolvedRef = useRef<ResolvedStream | null>(null);
  resolvedRef.current = resolved;

  const [status, setStatus] = useState<SessionStatus>('resolving');
  const statusRef = useRef<SessionStatus>('resolving');
  statusRef.current = status;

  const [errorInfo, setErrorInfo] = useState<ErrorInfo | null>(null);
  const errorInfoRef = useRef<ErrorInfo | null>(null);
  errorInfoRef.current = errorInfo;

  const [retryCount, setRetryCount] = useState(0);
  const [resolveNonce, setResolveNonce] = useState(0);
  const [attemptKey, setAttemptKey] = useState(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  const [needsUserPlay, setNeedsUserPlay] = useState(false);
  const needsUserPlayRef = useRef(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [ended, setEnded] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);

  const [volume, setVolume] = useState(1);
  const volumeRef = useRef(1);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);

  const [fullscreen, setFullscreen] = useState(false);
  const [aspect, setAspect] = useState<AspectMode>('auto');
  const [controlsVisible, setControlsVisible] = useState(true);

  const [audioTracks, setAudioTracks] = useState<MediaTrack[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<MediaTrack[]>([]);
  const [audioIndex, setAudioIndex] = useState<number | null>(null);
  const [subtitleIndex, setSubtitleIndex] = useState(-1);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [favoriteActive, setFavoriteActive] = useState(false);
  const [resumeNotice, setResumeNotice] = useState<string | null>(null);
  const liveEpg = useChannelEpg(
    media.list.id,
    media.kind === 'live' ? media.item.tvgId || null : null,
  );

  const shellRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const engineRef = useRef<PlayerEngine | null>(null);
  const attemptsRef = useRef(0);
  const mountedRef = useRef(true);
  const zappingRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const playResetTimerRef = useRef<number | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const loadTimerRef = useRef<number | null>(null);
  const resumeNoticeTimerRef = useRef<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Seguimiento de progreso/historial (Fase 4)
  const resumeRef = useRef<{ time: number; applied: boolean }>({ time: 0, applied: false });
  const historyRecordedKeyRef = useRef<string | null>(null);
  const playbackTimeRef = useRef(0);
  const playbackDurationRef = useRef(0);
  const lastProgressAtRef = useRef(0);

  const latestRef = useRef<{
    attemptPlay: () => void;
    handleFatal: (error: PlayerEngineError) => void;
    syncTracks: () => void;
    bumpControls: () => void;
    pinControls: () => void;
    closePlayer: () => void;
    togglePlay: () => void;
    toggleMute: () => void;
    toggleFullscreen: () => void;
    seekBy: (delta: number) => void;
    changeVolume: (value: number) => void;
    zap: (direction: 1 | -1) => void;
    stepEpisode: (delta: number) => void;
    flushProgress: (mode: 'silent' | 'notify' | 'complete') => void;
  } | null>(null);

  // ---------------------------------------------------------------------------
  // Temporizadores y utilidades
  // ---------------------------------------------------------------------------

  const clearRetryTimer = (): void => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };
  const clearPlayResetTimer = (): void => {
    if (playResetTimerRef.current !== null) {
      window.clearTimeout(playResetTimerRef.current);
      playResetTimerRef.current = null;
    }
  };
  const clearControlsTimer = (): void => {
    if (controlsTimerRef.current !== null) {
      window.clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    }
  };
  const clearLoadTimer = (): void => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
  };

  const pinControls = (): void => {
    clearControlsTimer();
    setControlsVisible(true);
  };

  const bumpControls = (): void => {
    clearControlsTimer();
    setControlsVisible(true);
    if (isPlayingRef.current && statusRef.current === 'ready' && !needsUserPlayRef.current) {
      controlsTimerRef.current = window.setTimeout(() => {
        controlsTimerRef.current = null;
        setControlsVisible(false);
      }, CONTROLS_HIDE_MS);
    }
  };

  const closePlayer = (): void => {
    closePlayerStore();
  };

  // ---------------------------------------------------------------------------
  // Acciones del reproductor
  // ---------------------------------------------------------------------------

  const handlePlayError = (error: unknown): void => {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'AbortError') return;
    if (name === 'NotAllowedError') {
      needsUserPlayRef.current = true;
      isPlayingRef.current = false;
      setIsPlaying(false);
      setNeedsUserPlay(true);
      setIsBuffering(false);
      setStatus('ready');
      statusRef.current = 'ready';
      pinControls();
    }
  };

  const attemptPlay = (): void => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const promise = engine.play();
      if (promise && typeof promise.catch === 'function') promise.catch(handlePlayError);
    } catch (error) {
      handlePlayError(error);
    }
  };

  const syncTracks = (): void => {
    const engine = engineRef.current;
    if (!engine) return;
    const audio = engine.getAudioTracks();
    const subs = engine.getSubtitleTracks();
    setAudioTracks(audio);
    setAudioIndex(audio.find((track) => track.selected)?.index ?? audio[0]?.index ?? null);
    setSubtitleTracks(subs);
    setSubtitleIndex(subs.find((track) => track.selected)?.index ?? -1);
  };

  const currentProgressRecord = (): ProgressRecord | null => {
    const current = mediaRef.current;
    const stream = resolvedRef.current;
    if (!current || !stream || stream.live) return null;
    if (current.kind !== 'movie' && current.kind !== 'episodes') return null;

    const durationSec = playbackDurationRef.current;
    const positionSec = playbackTimeRef.current;
    if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(positionSec)) {
      return null;
    }

    const listInfo = current.list;
    const updatedAt = new Date().toISOString();

    if (current.kind === 'movie') {
      const item = current.item;
      return {
        id: libraryRecordId(listInfo.id, item.stableKey),
        listId: listInfo.id,
        listName: listInfo.name,
        kind: 'movie',
        stableKey: item.stableKey,
        seriesStableKey: null,
        title: item.name,
        subtitle: `Película · ${item.groupName}`,
        poster: item.logo,
        groupName: item.groupName,
        season: null,
        episode: null,
        episodeTitle: null,
        positionSec,
        durationSec,
        updatedAt,
      };
    }

    const episode = current.episodes[current.index];
    if (!episode) return null;
    const series = current.series;
    return {
      id: libraryRecordId(listInfo.id, episode.stableKey),
      listId: listInfo.id,
      listName: listInfo.name,
      kind: 'episode',
      stableKey: episode.stableKey,
      seriesStableKey: series.stableKey,
      title: series.name,
      subtitle: `${formatEpisodeCode(episode.season, episode.episode)} · ${episode.title}`,
      poster: series.cover,
      groupName: series.groupName,
      season: episode.season,
      episode: episode.episode,
      episodeTitle: episode.title,
      positionSec,
      durationSec,
      updatedAt,
    };
  };

  /** Guarda la posición (o la borra si el contenido está prácticamente terminado). */
  const flushProgress = (mode: 'silent' | 'notify' | 'complete'): void => {
    const record = currentProgressRecord();
    if (!record) return;
    lastProgressAtRef.current = Date.now();

    if (mode === 'complete' || record.positionSec >= record.durationSec * 0.95) {
      void removeProgressAction(record.listId, record.stableKey).catch(() => undefined);
      return;
    }
    if (record.positionSec < 1) return;

    if (mode === 'notify') void saveProgressWithNotify(record).catch(() => undefined);
    else void saveProgressSilent(record).catch(() => undefined);
  };

  /** Registra la reproducción en el historial reciente (una vez por carga de contenido). */
  const recordHistoryForCurrent = (): void => {
    const current = mediaRef.current;
    const stream = resolvedRef.current;
    if (!current || !stream) return;

    const listInfo = current.list;
    let entry: Omit<HistoryRecord, 'id' | 'playCount' | 'lastWatchedAt'>;
    let identity: string;

    if (current.kind === 'live') {
      const item = current.item;
      identity = `channel:${item.stableKey}`;
      entry = {
        listId: listInfo.id,
        listName: listInfo.name,
        stableKey: item.stableKey,
        entityType: 'channel',
        seriesStableKey: null,
        title: item.name,
        subtitle: `Directo · ${current.groupName}`,
        poster: item.logo,
        groupName: current.groupName,
        season: null,
        episode: null,
        episodeTitle: null,
      };
    } else if (current.kind === 'movie') {
      const item = current.item;
      identity = `movie:${item.stableKey}`;
      entry = {
        listId: listInfo.id,
        listName: listInfo.name,
        stableKey: item.stableKey,
        entityType: 'movie',
        seriesStableKey: null,
        title: item.name,
        subtitle: `Película · ${item.groupName}`,
        poster: item.logo,
        groupName: item.groupName,
        season: null,
        episode: null,
        episodeTitle: null,
      };
    } else {
      const episode = current.episodes[current.index];
      if (!episode) return;
      const series = current.series;
      identity = `episode:${episode.stableKey}`;
      entry = {
        listId: listInfo.id,
        listName: listInfo.name,
        stableKey: episode.stableKey,
        entityType: 'episode',
        seriesStableKey: series.stableKey,
        title: series.name,
        subtitle: `${formatEpisodeCode(episode.season, episode.episode)} · ${episode.title}`,
        poster: series.cover,
        groupName: series.groupName,
        season: episode.season,
        episode: episode.episode,
        episodeTitle: episode.title,
      };
    }

    if (historyRecordedKeyRef.current === identity) return;
    historyRecordedKeyRef.current = identity;
    void recordHistoryAction(entry).catch(() => undefined);
  };

  const applyResumeIfNeeded = (): void => {
    const video = videoRef.current;
    const resume = resumeRef.current;
    if (!video || resume.applied || resume.time <= 0) return;
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    resume.applied = true;
    if (resume.time >= duration - 1) return;
    try {
      video.currentTime = resume.time;
      playbackTimeRef.current = resume.time;
      setCurrentTime(resume.time);
    } catch {
      return;
    }
    setResumeNotice(`Reanudado en ${formatTime(resume.time)}`);
    if (resumeNoticeTimerRef.current !== null) window.clearTimeout(resumeNoticeTimerRef.current);
    resumeNoticeTimerRef.current = window.setTimeout(() => {
      resumeNoticeTimerRef.current = null;
      setResumeNotice(null);
    }, 3500);
  };

  const failPlayback = (error: PlayerEngineError): void => {
    clearRetryTimer();
    setStatus('error');
    statusRef.current = 'error';
    setIsBuffering(false);
    setErrorInfo({
      kind: 'playback',
      title: 'No se pudo reproducir',
      message: error.message,
      hint: buildPlaybackHint(error, resolvedRef.current),
    });
    pinControls();
  };

  const handleFatal = (error: PlayerEngineError): void => {
    if (!mountedRef.current) return;
    clearPlayResetTimer();
    clearLoadTimer();
    const attempts = attemptsRef.current;
    if (attempts < MAX_AUTO_RETRIES) {
      const next = attempts + 1;
      attemptsRef.current = next;
      setRetryCount(next);
      setStatus('retrying');
      statusRef.current = 'retrying';
      setErrorInfo(null);
      setIsBuffering(false);
      pinControls();
      clearRetryTimer();
      const delay = 700 * next;
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        if (!mountedRef.current) return;
        setAttemptKey((key) => key + 1);
      }, delay);
      return;
    }
    failPlayback(error);
  };

  const togglePlay = (): void => {
    const video = videoRef.current;
    if (!video || !engineRef.current) return;
    if (statusRef.current === 'resolving' || statusRef.current === 'error') return;
    if (video.paused || video.ended) {
      if (video.ended) {
        try {
          video.currentTime = 0;
        } catch {
          // ignorar
        }
        resumeRef.current = { time: 0, applied: true };
        setEnded(false);
        playbackTimeRef.current = 0;
        setCurrentTime(0);
      }
      try {
        const promise = video.play();
        if (promise && typeof promise.catch === 'function') promise.catch(handlePlayError);
      } catch (error) {
        handlePlayError(error);
      }
    } else {
      video.pause();
    }
    bumpControls();
  };

  const changeVolume = (value: number): void => {
    const video = videoRef.current;
    const next = Math.max(0, Math.min(1, value));
    if (!video) return;
    video.volume = next;
    if (next > 0) {
      video.muted = false;
    } else {
      video.muted = true;
    }
    setVolume(next);
    volumeRef.current = next;
    setMuted(video.muted);
    mutedRef.current = video.muted;
    bumpControls();
  };

  const toggleMute = (): void => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
    mutedRef.current = video.muted;
    bumpControls();
  };

  const seekBy = (delta: number): void => {
    const video = videoRef.current;
    if (!video || resolvedRef.current?.live) return;
    const total = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    if (!total) return;
    const next = Math.max(0, Math.min(total, (video.currentTime || 0) + delta));
    try {
      video.currentTime = next;
      playbackTimeRef.current = next;
      setCurrentTime(next);
    } catch {
      // ignorar
    }
    bumpControls();
  };

  const handleSeek = (value: number): void => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(value)) return;
    try {
      video.currentTime = value;
      playbackTimeRef.current = value;
      setCurrentTime(value);
    } catch {
      // ignorar
    }
    bumpControls();
  };

  const toggleFullscreen = (): void => {
    const shell = shellRef.current;
    if (!shell) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else if (typeof shell.requestFullscreen === 'function') {
      void shell.requestFullscreen().catch(() => undefined);
    }
    bumpControls();
  };

  /** Limpia el estado de reproducción al cambiar de canal/episodio para no mostrar errores antiguos. */
  const prepareMediaSwitch = (): void => {
    flushProgress('notify');
    historyRecordedKeyRef.current = null;
    clearRetryTimer();
    clearPlayResetTimer();
    clearLoadTimer();
    attemptsRef.current = 0;
    setRetryCount(0);
    setErrorInfo(null);
    errorInfoRef.current = null;
    setResolved(null);
    resolvedRef.current = null;
    setStatus('resolving');
    statusRef.current = 'resolving';
    setIsBuffering(false);
  };

  const stepEpisode = (delta: number): void => {
    const current = mediaRef.current;
    if (current.kind !== 'episodes') return;
    const nextIndex = current.index + delta;
    if (nextIndex < 0 || nextIndex >= current.episodes.length) return;
    prepareMediaSwitch();
    setMedia({ ...current, index: nextIndex });
    pinControls();
  };

  const zap = async (direction: 1 | -1): Promise<void> => {
    const current = mediaRef.current;
    if (current.kind !== 'live' || zappingRef.current) return;
    zappingRef.current = true;
    try {
      const next = await getAdjacentItem({
        listId: current.list.id,
        generation: current.item.generation,
        kind: 'live',
        groupId: current.groupId,
        order: current.item.order,
        direction: direction > 0 ? 'next' : 'prev',
      });
      if (!mountedRef.current) return;
      if (next && next.id !== current.item.id) {
        prepareMediaSwitch();
        setMedia({ ...current, item: next });
        pinControls();
      } else if (next && next.id === current.item.id) {
        // Solo hay un canal en la categoría: se reintenta el mismo stream.
        attemptsRef.current = 0;
        setRetryCount(0);
        setAttemptKey((key) => key + 1);
      }
    } catch {
      // Si el catálogo cambió mientras se reproducía, se ignora el zapping.
    } finally {
      zappingRef.current = false;
    }
  };

  const handleAudioChange = (index: number): void => {
    engineRef.current?.selectAudioTrack(index);
    syncTracks();
    bumpControls();
  };

  const handleSubtitleChange = (index: number): void => {
    engineRef.current?.selectSubtitleTrack(index);
    syncTracks();
    bumpControls();
  };

  const handleManualRetry = (): void => {
    clearRetryTimer();
    clearPlayResetTimer();
    clearLoadTimer();
    attemptsRef.current = 0;
    setRetryCount(0);
    setErrorInfo(null);
    setIsBuffering(false);
    if (errorInfoRef.current?.kind === 'playback' && resolvedRef.current) {
      setAttemptKey((key) => key + 1);
    } else {
      setResolveNonce((nonce) => nonce + 1);
    }
  };

  const goNextFromError = (): void => {
    const current = mediaRef.current;
    if (current.kind === 'live') void zap(1);
    else if (current.kind === 'episodes') stepEpisode(1);
  };

  // ---------------------------------------------------------------------------
  // Efectos: montaje, resolución de stream, motor, tamaño de escenario y teclado
  // ---------------------------------------------------------------------------

  useEffect(() => {
    mountedRef.current = true;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const raf = window.requestAnimationFrame(() => {
      shellRef.current?.focus({ preventScroll: true });
    });
    const onFullscreenChange = (): void => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      latestRef.current?.flushProgress('notify');
      mountedRef.current = false;
      window.cancelAnimationFrame(raf);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      clearRetryTimer();
      clearPlayResetTimer();
      clearControlsTimer();
      clearLoadTimer();
      if (resumeNoticeTimerRef.current !== null) {
        window.clearTimeout(resumeNoticeTimerRef.current);
        resumeNoticeTimerRef.current = null;
      }
      const engine = engineRef.current;
      engineRef.current = null;
      if (engine) {
        try {
          engine.destroy();
        } catch {
          // ignorar
        }
      }
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      document.body.style.overflow = previousOverflow;
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resolución de la URL de reproducción (descifra credenciales Xtream si hacen falta).
  useEffect(() => {
    let cancelled = false;
    clearRetryTimer();
    clearPlayResetTimer();
    clearLoadTimer();
    attemptsRef.current = 0;
    setRetryCount(0);
    historyRecordedKeyRef.current = null;
    playbackTimeRef.current = 0;
    playbackDurationRef.current = 0;
    lastProgressAtRef.current = 0;
    resumeRef.current = { time: 0, applied: false };
    if (resumeNoticeTimerRef.current !== null) {
      window.clearTimeout(resumeNoticeTimerRef.current);
      resumeNoticeTimerRef.current = null;
    }
    setResumeNotice(null);
    setResolved(null);
    resolvedRef.current = null;
    setErrorInfo(null);
    setStatus('resolving');
    statusRef.current = 'resolving';
    setNeedsUserPlay(false);
    needsUserPlayRef.current = false;
    setIsBuffering(false);
    setIsPlaying(false);
    isPlayingRef.current = false;
    setEnded(false);
    setAudioTracks([]);
    setSubtitleTracks([]);
    setAudioIndex(null);
    setSubtitleIndex(-1);
    pinControls();

    const resolve = async (): Promise<void> => {
      try {
        let secret: SecretXtream | null = null;
        if (media.list.sourceType === 'xtream') {
          await useVaultStore
            .getState()
            .ensureUnlocked(
              'Desbloquea la caja fuerte para reproducir contenido de tu servidor Xtream.',
            );
          if (cancelled) return;
          secret = readXtreamSecret(media.list.secretRef);
          if (!secret) {
            throw new AppError(
              'UNKNOWN',
              'No se pudieron leer las credenciales Xtream. Edita la lista en Ajustes para volver a introducirlas.',
            );
          }
        }

        const target: PlaybackTarget =
          media.kind === 'episodes'
            ? { kind: 'episode', episode: media.episodes[media.index]! }
            : { kind: media.kind, item: media.item };

        let stream = resolveStream({
          list: media.list,
          target,
          secret,
          options: { token: getProxyToken() || undefined },
        });

        // URLs sin extensión (habituales en canales en directo): se inspecciona el contenido
        // real a través del proxy para elegir MPEG-TS, HLS o vídeo nativo.
        if (needsStreamSniff(stream)) {
          const sniffed = await sniffStreamKind(stream.url);
          if (cancelled) return;
          const forced = sniffed ?? (stream.live && !stream.extension ? 'mpegts' : null);
          if (forced && forced !== stream.type) {
            stream = resolveStream({
              list: media.list,
              target,
              secret,
              options: { token: getProxyToken() || undefined, forceType: forced },
            });
          }
        }

        // Continúa desde la posición guardada (películas y episodios).
        const resumeKey =
          media.kind === 'episodes'
            ? (media.episodes[media.index]?.stableKey ?? null)
            : media.kind === 'movie'
              ? media.item.stableKey
              : null;
        let resumeTime = 0;
        if (resumeKey && !stream.live) {
          try {
            const saved = await getProgress(media.list.id, resumeKey);
            if (
              saved &&
              saved.durationSec > 0 &&
              saved.positionSec >= 1 &&
              saved.positionSec < saved.durationSec * 0.95
            ) {
              resumeTime = saved.positionSec;
            }
          } catch {
            resumeTime = 0;
          }
        }
        if (cancelled) return;
        resumeRef.current = { time: resumeTime, applied: false };
        setResolved(stream);
        resolvedRef.current = stream;
        setStatus('loading');
        statusRef.current = 'loading';
      } catch (error) {
        if (cancelled) return;
        const appError = toAppError(error);
        if (appError.code === 'VAULT_CANCELLED') {
          setStatus('error');
          statusRef.current = 'error';
          setErrorInfo({
            kind: 'vault',
            title: 'Caja fuerte bloqueada',
            message: 'Desbloquea la caja fuerte para reproducir contenido de tu servidor Xtream.',
          });
        } else {
          setStatus('error');
          statusRef.current = 'error';
          setErrorInfo({ kind: 'source', title: 'No se puede reproducir', message: appError.message });
        }
        pinControls();
      }
    };

    void resolve();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, resolveNonce]);

  // Creación y destrucción del motor de vídeo (se recrea en cada reintento).
  useEffect(() => {
    if (!resolved) return;
    const video = videoRef.current;
    if (!video) return;
    let disposed = false;

    // mpegts.js ejecuta el transmuxing en un Worker creado desde blob: necesita URL absoluta.
    // hls.js y el motor nativo también funcionan con la URL absoluta del proxy.
    const absoluteUrl = new URL(resolved.url, window.location.href).toString();

    const engine = createPlayerEngine({
      video,
      url: absoluteUrl,
      type: resolved.type,
      isLive: resolved.live,
      events: {
        onReady: () => {
          if (disposed) return;
          latestRef.current?.attemptPlay();
        },
        onTracksChanged: () => {
          if (!disposed) latestRef.current?.syncTracks();
        },
        onRecovering: () => {
          if (!disposed) setIsBuffering(true);
        },
        onFatalError: (error) => {
          if (!disposed) latestRef.current?.handleFatal(error);
        },
      },
    });
    engineRef.current = engine;

    video.volume = volumeRef.current;
    video.muted = mutedRef.current;

    const retrying = attemptsRef.current > 0;
    setStatus(retrying ? 'retrying' : 'loading');
    statusRef.current = retrying ? 'retrying' : 'loading';
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setEnded(false);
    setIsBuffering(false);
    setErrorInfo(null);

    try {
      engine.load();
    } catch {
      latestRef.current?.handleFatal(
        new PlayerEngineError('UNKNOWN', 'No se pudo iniciar la reproducción del stream.'),
      );
    }

    clearLoadTimer();
    loadTimerRef.current = window.setTimeout(() => {
      loadTimerRef.current = null;
      if (disposed) return;
      if (!isPlayingRef.current) latestRef.current?.handleFatal(
        new PlayerEngineError('TIMEOUT', 'El stream tardó demasiado en empezar a reproducirse.'),
      );
    }, LOAD_TIMEOUT_MS);

    return () => {
      disposed = true;
      clearLoadTimer();
      if (engineRef.current === engine) engineRef.current = null;
      try {
        engine.destroy();
      } catch {
        // ignorar
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignorar
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved, attemptKey]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = (): void =>
      setStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (document.querySelector('[data-testid="vault-modal"]')) return;
      const actions = latestRef.current;
      if (!actions) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      const isFormControl =
        tag === 'select' ||
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'button' ||
        tag === 'a' ||
        Boolean(target?.isContentEditable);

      if (event.key === 'Escape') {
        if (document.fullscreenElement) return; // el navegador sale primero de pantalla completa
        event.preventDefault();
        actions.closePlayer();
        return;
      }

      if (event.key === 'Tab') {
        const shell = shellRef.current;
        if (!shell) return;
        const focusables = Array.from(
          shell.querySelectorAll<HTMLElement>(
            'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.getClientRects().length > 0);
        if (focusables.length === 0) {
          event.preventDefault();
          shell.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !shell.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !shell.contains(active)) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      if (isFormControl) return;

      switch (event.key) {
        case ' ':
        case 'k':
        case 'K':
          event.preventDefault();
          actions.togglePlay();
          break;
        case 'm':
        case 'M':
          actions.toggleMute();
          break;
        case 'f':
        case 'F':
          actions.toggleFullscreen();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          if (resolvedRef.current?.live) void actions.zap(-1);
          else actions.seekBy(-10);
          break;
        case 'ArrowRight':
          event.preventDefault();
          if (resolvedRef.current?.live) void actions.zap(1);
          else actions.seekBy(10);
          break;
        case 'ArrowUp':
          event.preventDefault();
          actions.changeVolume((videoRef.current?.volume ?? 1) + 0.05);
          break;
        case 'ArrowDown':
          event.preventDefault();
          actions.changeVolume((videoRef.current?.volume ?? 1) - 0.05);
          break;
        case 'PageUp':
          event.preventDefault();
          if (mediaRef.current.kind === 'live') void actions.zap(-1);
          else if (mediaRef.current.kind === 'episodes') actions.stepEpisode(-1);
          break;
        case 'PageDown':
          event.preventDefault();
          if (mediaRef.current.kind === 'live') void actions.zap(1);
          else if (mediaRef.current.kind === 'episodes') actions.stepEpisode(1);
          break;
        default:
          break;
      }
      actions.bumpControls();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ---------------------------------------------------------------------------
  // Favorito del contenido en reproducción
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    if (!favoriteKey) {
      setFavoriteActive(false);
      return;
    }
    isFavorite(mediaRef.current.list.id, favoriteKey)
      .then((active) => {
        if (!cancelled) setFavoriteActive(active);
      })
      .catch(() => {
        if (!cancelled) setFavoriteActive(false);
      });
    return () => {
      cancelled = true;
    };
  }, [favoriteKey]);

  // ---------------------------------------------------------------------------
  // Eventos del elemento <video>
  // ---------------------------------------------------------------------------

  const handleVideoPlay = (): void => {
    isPlayingRef.current = true;
    setIsPlaying(true);
    setNeedsUserPlay(false);
    needsUserPlayRef.current = false;
  };

  const handleVideoPause = (): void => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    pinControls();
    const video = videoRef.current;
    if (video && !video.ended) flushProgress('notify');
  };

  const handleVideoPlaying = (): void => {
    clearLoadTimer();
    clearRetryTimer();
    isPlayingRef.current = true;
    setIsPlaying(true);
    setNeedsUserPlay(false);
    needsUserPlayRef.current = false;
    setIsBuffering(false);
    setEnded(false);
    setStatus('ready');
    statusRef.current = 'ready';
    if (attemptsRef.current > 0) {
      clearPlayResetTimer();
      playResetTimerRef.current = window.setTimeout(() => {
        playResetTimerRef.current = null;
        if (!mountedRef.current) return;
        attemptsRef.current = 0;
        setRetryCount(0);
      }, 1500);
    }
    const video = videoRef.current;
    if (video) {
      if (Number.isFinite(video.currentTime)) playbackTimeRef.current = video.currentTime;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        playbackDurationRef.current = video.duration;
      }
    }
    recordHistoryForCurrent();
    applyResumeIfNeeded();
    bumpControls();
  };

  const handleVideoWaiting = (): void => {
    if (isPlayingRef.current) setIsBuffering(true);
  };

  const handleVideoCanPlay = (): void => {
    setIsBuffering(false);
  };

  const handleVideoTimeUpdate = (): void => {
    const video = videoRef.current;
    if (!video) return;
    const position = video.currentTime || 0;
    const durationValue = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    playbackTimeRef.current = position;
    if (durationValue > 0) playbackDurationRef.current = durationValue;
    setCurrentTime(position);
    let end = 0;
    try {
      if (video.buffered.length > 0) end = video.buffered.end(video.buffered.length - 1);
    } catch {
      end = 0;
    }
    setBufferedEnd(end);

    // Guardado periódico de «continuar viendo» (cada ~4 s) mientras no esté casi terminado.
    if (
      durationValue > 0 &&
      position >= 1 &&
      position < durationValue * 0.95 &&
      Date.now() - lastProgressAtRef.current >= 4000
    ) {
      flushProgress('silent');
    }
  };

  const handleVideoDuration = (): void => {
    const video = videoRef.current;
    if (!video) return;
    const value = video.duration;
    const safe = Number.isFinite(value) && value > 0 ? value : 0;
    if (safe > 0) playbackDurationRef.current = safe;
    setDuration(safe);
    applyResumeIfNeeded();
  };

  const handleVideoEnded = (): void => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    setIsBuffering(false);
    setEnded(true);
    pinControls();
    const video = videoRef.current;
    if (video) {
      if (Number.isFinite(video.currentTime)) playbackTimeRef.current = video.currentTime;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        playbackDurationRef.current = video.duration;
      }
    }
    flushProgress('complete');
    const current = mediaRef.current;
    if (current.kind === 'episodes' && current.index < current.episodes.length - 1) {
      prepareMediaSwitch();
      setMedia({ ...current, index: current.index + 1 });
    }
  };

  const handleVideoVolumeChange = (): void => {
    const video = videoRef.current;
    if (!video) return;
    setVolume(video.volume);
    volumeRef.current = video.volume;
    setMuted(video.muted);
    mutedRef.current = video.muted;
  };

  // ---------------------------------------------------------------------------
  // Datos derivados para la interfaz
  // ---------------------------------------------------------------------------

  latestRef.current = {
    attemptPlay,
    handleFatal,
    syncTracks,
    bumpControls,
    pinControls,
    closePlayer,
    togglePlay,
    toggleMute,
    toggleFullscreen,
    seekBy,
    changeVolume,
    zap,
    stepEpisode,
    flushProgress,
  };

  const toggleCurrentFavorite = async (): Promise<void> => {
    if (!favoriteTarget) return;
    try {
      const active = await toggleFavoriteAction(mediaRef.current.list, favoriteTarget);
      setFavoriteActive(active);
    } catch {
      // Si falla el almacenamiento local, el botón mantiene su estado anterior.
    }
  };

  const currentEpisode = media.kind === 'episodes' ? (media.episodes[media.index] ?? null) : null;
  const isLiveStream = resolved?.live ?? (media.kind === 'live');

  let title = '';
  let subtitle = '';
  if (media.kind === 'live') {
    title = media.item.name;
    subtitle = `${media.groupName} · Directo`;
  } else if (media.kind === 'movie') {
    title = media.item.name;
    subtitle = `${media.item.groupName} · Película`;
  } else {
    title = media.series.name;
    subtitle = currentEpisode
      ? `${formatEpisodeCode(currentEpisode.season, currentEpisode.episode)} · ${currentEpisode.title}`
      : 'Serie';
  }

  const canNext =
    media.kind === 'live' || (media.kind === 'episodes' && media.index < media.episodes.length - 1);
  const canPrev = media.kind === 'live' || (media.kind === 'episodes' && media.index > 0);

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const playedPct = safeDuration > 0 ? Math.min(100, (currentTime / safeDuration) * 100) : 0;
  const bufferedPct =
    safeDuration > 0 ? Math.min(100, (bufferedEnd / safeDuration) * 100) : 0;

  const aspectOption = ASPECT_OPTIONS.find((option) => option.value === aspect) ?? ASPECT_OPTIONS[0]!;
  let frameStyle: CSSProperties = { width: '100%', height: '100%' };
  if (aspectOption.ratio && stageSize.width > 0 && stageSize.height > 0) {
    const ratio = aspectOption.ratio;
    const stageRatio = stageSize.width / stageSize.height;
    if (stageRatio > ratio) {
      const height = stageSize.height;
      frameStyle = { width: `${Math.round(height * ratio)}px`, height: `${height}px` };
    } else {
      const width = stageSize.width;
      frameStyle = { width: `${width}px`, height: `${Math.round(width / ratio)}px` };
    }
  }

  const enginesBusy = status === 'resolving' || status === 'loading' || status === 'retrying';
  const showBigPlay = status === 'ready' && !errorInfo && (needsUserPlay || ended) && !isPlaying;
  const statusTitle =
    status === 'resolving'
      ? 'Preparando la reproducción…'
      : status === 'retrying'
        ? `Se perdió la señal. Reintentando (${Math.max(1, retryCount)}/${MAX_AUTO_RETRIES})…`
        : status === 'loading'
          ? retryCount > 0
            ? `Reintentando (${retryCount}/${MAX_AUTO_RETRIES})…`
            : 'Cargando stream…'
          : 'Almacenando en búfer…';
  const showStatusOverlay =
    status === 'resolving' ||
    status === 'loading' ||
    status === 'retrying' ||
    (isBuffering && status === 'ready' && !errorInfo && !needsUserPlay && !ended);

  return (
    <div
      className={`player-overlay${controlsVisible ? '' : ' player-overlay--idle'}`}
      data-testid="player-overlay"
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
    >
      <div
        ref={shellRef}
        className="player-shell"
        tabIndex={-1}
        data-testid="player-shell"
        role="dialog"
        aria-modal="true"
        aria-label={`Reproductor: ${title}`}
      >
        <div ref={stageRef} className="player-stage">
          <div
            className={`player-frame${aspect === 'auto' ? ' player-frame--contain' : ' player-frame--fill'}`}
            style={frameStyle}
          >
            <video
              ref={videoRef}
              className="player-video"
              playsInline
              preload="auto"
              data-testid="player-video"
              onClick={() => {
                shellRef.current?.focus({ preventScroll: true });
                togglePlay();
              }}
              onDoubleClick={toggleFullscreen}
              onPlay={handleVideoPlay}
              onPause={handleVideoPause}
              onPlaying={handleVideoPlaying}
              onWaiting={handleVideoWaiting}
              onStalled={handleVideoWaiting}
              onCanPlay={handleVideoCanPlay}
              onTimeUpdate={handleVideoTimeUpdate}
              onDurationChange={handleVideoDuration}
              onLoadedMetadata={handleVideoDuration}
              onEnded={handleVideoEnded}
              onVolumeChange={handleVideoVolumeChange}
            />
          </div>
        </div>

        <header className="player-topbar">
          <button
            type="button"
            className="player-icon-btn player-back"
            onClick={closePlayer}
            aria-label="Volver"
            title="Volver (Esc)"
            data-testid="player-back"
          >
            <ArrowLeft size={22} aria-hidden="true" />
          </button>
          <div className="player-heading">
            <p className="player-title" data-testid="player-title">
              {title}
            </p>
            <p className="player-subtitle" data-testid="player-subtitle">
              {subtitle}
              {resolved ? ` · ${engineLabel(resolved)} · ${resolved.displayOrigin}` : ''}
            </p>
            {isLiveStream && liveEpg?.now && (
              <div className="player-epg" data-testid="player-epg">
                <p className="player-epg-now">
                  <span className="player-epg-tag">Ahora</span>
                  <span className="player-epg-title" data-testid="player-epg-now-title">
                    {liveEpg.now.title}
                  </span>
                  <span className="player-epg-time">
                    {formatEpgRange(liveEpg.now.start, liveEpg.now.end)}
                  </span>
                </p>
                {liveEpg.next && (
                  <p className="player-epg-next" data-testid="player-epg-next">
                    <span className="player-epg-tag player-epg-tag--next">Después</span>
                    <span className="player-epg-next-title">{liveEpg.next.title}</span>
                    <span className="player-epg-time">{formatEpgClock(liveEpg.next.start)}</span>
                  </p>
                )}
              </div>
            )}
            {resumeNotice && (
              <span className="player-resume-chip" data-testid="player-resume-chip">
                {resumeNotice}
              </span>
            )}
          </div>
          <button
            type="button"
            className={`player-icon-btn player-fav-btn${favoriteActive ? ' is-active' : ''}`}
            onClick={() => void toggleCurrentFavorite()}
            aria-pressed={favoriteActive}
            aria-label={favoriteActive ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            title={favoriteActive ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            data-testid="player-favorite"
          >
            <Heart size={19} fill={favoriteActive ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
          {isLiveStream && (
            <span className="player-live-badge" data-testid="player-live-badge">
              <span className="live-dot" aria-hidden="true" />
              EN DIRECTO
            </span>
          )}
        </header>

        {showBigPlay && (
          <button
            type="button"
            className="player-big-play"
            onClick={() => {
              shellRef.current?.focus({ preventScroll: true });
              togglePlay();
            }}
            data-testid="player-big-play"
          >
            <span className="player-big-play-icon">
              <Play size={32} fill="currentColor" aria-hidden="true" />
            </span>
            <span>{ended ? 'Volver a reproducir' : 'Reproducir'}</span>
          </button>
        )}

        {showStatusOverlay && (
          <div className="player-status" role="status" data-testid="player-status">
            <Loader2 size={34} className="spin" aria-hidden="true" />
            <p className="player-status-title" data-testid="player-status-title">
              {statusTitle}
            </p>
            {resolved && (
              <p className="player-status-sub">
                {resolved.live ? 'Directo' : 'Bajo demanda'} · {engineLabel(resolved)} ·{' '}
                {resolved.displayOrigin}
              </p>
            )}
            {(status === 'loading' || status === 'retrying') && (
              <button type="button" className="btn btn--secondary btn--sm" onClick={closePlayer}>
                Cancelar
              </button>
            )}
          </div>
        )}

        {status === 'error' && errorInfo && (
          <div className="player-error" role="alert" data-testid="player-error">
            <span className="player-error-icon">
              <AlertTriangle size={26} aria-hidden="true" />
            </span>
            <h2 className="player-error-title">{errorInfo.title}</h2>
            <p className="player-error-message" data-testid="player-error-message">
              {errorInfo.message}
            </p>
            {errorInfo.hint && <p className="player-error-hint">{errorInfo.hint}</p>}
            <div className="player-error-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleManualRetry}
                data-testid="player-retry"
              >
                <RefreshCw size={16} aria-hidden="true" />
                {errorInfo.kind === 'vault' ? 'Desbloquear' : 'Reintentar'}
              </button>
              {canNext && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={goNextFromError}
                  data-testid="player-next-on-error"
                >
                  {media.kind === 'live' ? 'Siguiente canal' : 'Siguiente episodio'}
                </button>
              )}
              <button type="button" className="btn btn--ghost" onClick={closePlayer}>
                Volver
              </button>
            </div>
          </div>
        )}

        <div className="player-controls" data-testid="player-controls">
          {!isLiveStream && (
            <div className="player-seek-row">
              <span className="player-time" data-testid="player-current-time">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                className="player-seek"
                min={0}
                max={safeDuration || 0}
                step={0.1}
                value={Math.min(currentTime, safeDuration || 0)}
                onChange={(event) => handleSeek(Number(event.target.value))}
                aria-label="Progreso del vídeo"
                disabled={safeDuration <= 0}
                data-testid="player-seek"
                style={
                  {
                    '--played': `${playedPct}%`,
                    '--buffered': `${Math.max(playedPct, bufferedPct)}%`,
                  } as CSSProperties
                }
              />
              <span className="player-time" data-testid="player-duration">
                {formatTime(safeDuration)}
              </span>
            </div>
          )}

          <div className="player-controls-row">
            <div className="player-controls-group">
              <button
                type="button"
                className="player-icon-btn"
                onClick={togglePlay}
                disabled={enginesBusy || status === 'error'}
                aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                title={isPlaying ? 'Pausar (Espacio)' : 'Reproducir (Espacio)'}
                data-testid="player-play-toggle"
              >
                {isPlaying ? (
                  <Pause size={21} fill="currentColor" aria-hidden="true" />
                ) : (
                  <Play size={21} fill="currentColor" aria-hidden="true" />
                )}
              </button>

              {media.kind === 'live' && (
                <>
                  <button
                    type="button"
                    className="player-icon-btn"
                    onClick={() => void zap(-1)}
                    aria-label="Canal anterior"
                    title="Canal anterior (← / RePág)"
                    data-testid="player-prev"
                  >
                    <SkipBack size={20} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="player-icon-btn"
                    onClick={() => void zap(1)}
                    aria-label="Canal siguiente"
                    title="Canal siguiente (→ / AvPág)"
                    data-testid="player-next"
                  >
                    <SkipForward size={20} aria-hidden="true" />
                  </button>
                </>
              )}

              {media.kind === 'episodes' && (
                <>
                  <button
                    type="button"
                    className="player-icon-btn"
                    onClick={() => stepEpisode(-1)}
                    disabled={!canPrev}
                    aria-label="Episodio anterior"
                    title="Episodio anterior (RePág)"
                    data-testid="player-prev"
                  >
                    <SkipBack size={20} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="player-icon-btn"
                    onClick={() => stepEpisode(1)}
                    disabled={!canNext}
                    aria-label="Episodio siguiente"
                    title="Episodio siguiente (AvPág)"
                    data-testid="player-next"
                  >
                    <SkipForward size={20} aria-hidden="true" />
                  </button>
                </>
              )}

              {!isLiveStream && (
                <>
                  <button
                    type="button"
                    className="player-icon-btn player-desktop-only"
                    onClick={() => seekBy(-10)}
                    aria-label="Retroceder 10 segundos"
                    title="Retroceder 10 s (←)"
                    data-testid="player-seek-back"
                  >
                    <RotateCcw size={19} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="player-icon-btn player-desktop-only"
                    onClick={() => seekBy(10)}
                    aria-label="Avanzar 10 segundos"
                    title="Avanzar 10 s (→)"
                    data-testid="player-seek-forward"
                  >
                    <RotateCw size={19} aria-hidden="true" />
                  </button>
                </>
              )}

              <div className="player-volume">
                <button
                  type="button"
                  className="player-icon-btn"
                  onClick={toggleMute}
                  aria-label={muted || volume === 0 ? 'Activar sonido' : 'Silenciar'}
                  title="Silenciar (M)"
                  data-testid="player-mute"
                >
                  {muted || volume === 0 ? (
                    <VolumeX size={20} aria-hidden="true" />
                  ) : volume < 0.5 ? (
                    <Volume1 size={20} aria-hidden="true" />
                  ) : (
                    <Volume2 size={20} aria-hidden="true" />
                  )}
                </button>
                <input
                  type="range"
                  className="player-volume-range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(event) => changeVolume(Number(event.target.value))}
                  aria-label="Volumen"
                  data-testid="player-volume"
                />
              </div>
            </div>

            <div className="player-controls-group player-controls-group--right">
              <label className="player-select-wrap" title="Pista de audio">
                <AudioLines size={16} aria-hidden="true" />
                <span className="sr-only">Pista de audio</span>
                <select
                  className="player-select"
                  value={audioTracks.length === 0 ? 0 : (audioIndex ?? 0)}
                  onChange={(event) => handleAudioChange(Number(event.target.value))}
                  disabled={audioTracks.length === 0}
                  data-testid="player-audio-select"
                >
                  {audioTracks.length === 0 ? (
                    <option value={0}>Pista única</option>
                  ) : (
                    audioTracks.map((track) => (
                      <option key={track.index} value={track.index}>
                        {track.label}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <label className="player-select-wrap" title="Subtítulos">
                <Subtitles size={16} aria-hidden="true" />
                <span className="sr-only">Subtítulos</span>
                <select
                  className="player-select"
                  value={subtitleTracks.length === 0 ? -1 : subtitleIndex}
                  onChange={(event) => handleSubtitleChange(Number(event.target.value))}
                  disabled={subtitleTracks.length === 0}
                  data-testid="player-subtitle-select"
                >
                  <option value={-1}>
                    {subtitleTracks.length === 0 ? 'No disponibles' : 'Desactivados'}
                  </option>
                  {subtitleTracks.map((track) => (
                    <option key={track.index} value={track.index}>
                      {track.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="player-select-wrap" title="Relación de aspecto">
                <Scaling size={16} aria-hidden="true" />
                <span className="sr-only">Relación de aspecto</span>
                <select
                  className="player-select"
                  value={aspect}
                  onChange={(event) => {
                    setAspect(event.target.value as AspectMode);
                    bumpControls();
                  }}
                  data-testid="player-aspect-select"
                >
                  {ASPECT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="player-icon-btn"
                onClick={toggleFullscreen}
                aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
                title="Pantalla completa (F)"
                data-testid="player-fullscreen"
              >
                {fullscreen ? (
                  <Minimize size={20} aria-hidden="true" />
                ) : (
                  <Maximize size={20} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
