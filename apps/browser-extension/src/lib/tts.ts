import { ApiError } from './api';

export type TtsStatus = 'idle' | 'loading' | 'playing';

export interface TtsAudioLike {
  onended: ((...args: never[]) => unknown) | null;
  onerror: ((...args: never[]) => unknown) | null;
  play(): Promise<void>;
  pause(): void;
}

export interface TtsControllerDeps {
  createAudio?: (url: string) => TtsAudioLike;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  onChange?: () => void;
  onUnauthorized?: () => void;
}

export interface TtsStateSnapshot {
  status: TtsStatus;
  activeKey: string | null;
  error: string | null;
}

const DEFAULT_TTS_ERROR = 'امکان پخش تلفظ وجود ندارد.';

/**
 * Single-clip audio controller for English card pronunciation in the extension.
 * Guarantees at most one active clip, cleans up ObjectURLs on stop/switch/error,
 * and exposes loading/playing/error state for UI rendering.
 */
export class ExtensionTtsController {
  private audio: TtsAudioLike | null = null;
  private objectUrl: string | null = null;
  private generation = 0;
  private _status: TtsStatus = 'idle';
  private _activeKey: string | null = null;
  private _error: string | null = null;

  constructor(private readonly deps: TtsControllerDeps = {}) {}

  get snapshot(): TtsStateSnapshot {
    return {
      status: this._status,
      activeKey: this._activeKey,
      error: this._error,
    };
  }

  isActive(key: string): boolean {
    return this._activeKey === key && this._status !== 'idle';
  }

  async toggle(
    key: string,
    text: string,
    fetchBlob: () => Promise<Blob>,
  ): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;

    if (this._activeKey === key && this._status !== 'idle') {
      this.stop();
      return;
    }

    const generation = ++this.generation;
    this.releaseMedia();
    this._activeKey = key;
    this._status = 'loading';
    this._error = null;
    this.deps.onChange?.();

    let blob: Blob;
    try {
      blob = await fetchBlob();
    } catch (err) {
      if (generation !== this.generation) return;
      this.releaseMedia();
      this._activeKey = null;
      this._status = 'idle';
      if (err instanceof ApiError && err.status === 401) {
        this._error = null;
        this.deps.onChange?.();
        this.deps.onUnauthorized?.();
        return;
      }
      this._error =
        err instanceof ApiError && err.message
          ? err.message
          : DEFAULT_TTS_ERROR;
      this.deps.onChange?.();
      return;
    }

    if (generation !== this.generation) return;

    const createUrl =
      this.deps.createObjectURL ?? ((b: Blob) => URL.createObjectURL(b));
    const createAudio = this.deps.createAudio ?? ((u: string) => new Audio(u));

    try {
      const url = createUrl(blob);
      this.objectUrl = url;
      const audio = createAudio(url);
      this.audio = audio;

      audio.onended = () => {
        if (generation !== this.generation) return;
        this.releaseMedia();
        this._activeKey = null;
        this._status = 'idle';
        this.deps.onChange?.();
      };

      audio.onerror = () => {
        if (generation !== this.generation) return;
        this.releaseMedia();
        this._activeKey = null;
        this._status = 'idle';
        this._error = DEFAULT_TTS_ERROR;
        this.deps.onChange?.();
      };

      this._status = 'playing';
      this.deps.onChange?.();

      await audio.play();
    } catch {
      if (generation !== this.generation) return;
      this.releaseMedia();
      this._activeKey = null;
      this._status = 'idle';
      this._error = DEFAULT_TTS_ERROR;
      this.deps.onChange?.();
    }
  }

  stop(clearError = true, silent = false): void {
    const hadState =
      this._status !== 'idle' ||
      this._activeKey !== null ||
      this.audio !== null ||
      this.objectUrl !== null ||
      (clearError && this._error !== null);

    this.generation++;
    this.releaseMedia();
    this._status = 'idle';
    this._activeKey = null;
    if (clearError) {
      this._error = null;
    }
    if (hadState && !silent) {
      this.deps.onChange?.();
    }
  }

  private releaseMedia(): void {
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      try {
        this.audio.pause();
      } catch {
        // ignore audio pause errors in non-browser test environments
      }
      this.audio = null;
    }
    if (this.objectUrl) {
      const revokeUrl =
        this.deps.revokeObjectURL ?? ((u: string) => URL.revokeObjectURL(u));
      try {
        revokeUrl(this.objectUrl);
      } catch {
        // ignore revoke errors
      }
      this.objectUrl = null;
    }
  }
}
