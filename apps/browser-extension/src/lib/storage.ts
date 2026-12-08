import type { ExtensionNewTabSummary } from './api';
import type { PomodoroState } from './pomodoro';

export type ThemePreference = 'light' | 'dark';

export interface PendingConnectState {
  state: string;
  createdAt: number;
}

export interface ExtensionStorageShape {
  token?: string | null;
  theme?: ThemePreference;
  pomodoro?: PomodoroState;
  cachedSummary?: ExtensionNewTabSummary | null;
  pendingConnect?: PendingConnectState | null;
}

interface BrowserStorageArea {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

interface ChromeStorageArea {
  get(
    keys: string | string[],
    callback: (items: Record<string, unknown>) => void,
  ): void;
  set(items: Record<string, unknown>, callback?: () => void): void;
  remove(keys: string | string[], callback?: () => void): void;
}

interface StorageChangeListener {
  addListener(
    callback: (
      changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
      areaName: string,
    ) => void,
  ): void;
  removeListener?(
    callback: (
      changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
      areaName: string,
    ) => void,
  ): void;
}

const FALLBACK_PREFIX = 'poshtetgarm_ext_';

function getBrowserApi(): {
  browserStorage?: BrowserStorageArea;
  chromeStorage?: ChromeStorageArea;
  onChanged?: StorageChangeListener;
} {
  const g = globalThis as unknown as {
    browser?: {
      storage?: {
        local?: BrowserStorageArea;
        onChanged?: StorageChangeListener;
      };
    };
    chrome?: {
      storage?: {
        local?: ChromeStorageArea;
        onChanged?: StorageChangeListener;
      };
    };
  };
  if (g.browser?.storage?.local) {
    return {
      browserStorage: g.browser.storage.local,
      onChanged: g.browser.storage.onChanged,
    };
  }
  if (g.chrome?.storage?.local) {
    return {
      chromeStorage: g.chrome.storage.local,
      onChanged: g.chrome.storage.onChanged,
    };
  }
  return {};
}

export async function readStorage<K extends keyof ExtensionStorageShape>(
  key: K,
): Promise<ExtensionStorageShape[K] | undefined> {
  const { browserStorage, chromeStorage } = getBrowserApi();
  if (browserStorage) {
    const result = await browserStorage.get(key);
    return result[key] as ExtensionStorageShape[K] | undefined;
  }
  if (chromeStorage) {
    return new Promise((resolve) => {
      chromeStorage.get(key, (items) => {
        resolve(items[key] as ExtensionStorageShape[K] | undefined);
      });
    });
  }
  try {
    const raw = globalThis.localStorage?.getItem(`${FALLBACK_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as ExtensionStorageShape[K]) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeStorage<K extends keyof ExtensionStorageShape>(
  key: K,
  value: ExtensionStorageShape[K],
): Promise<void> {
  const { browserStorage, chromeStorage } = getBrowserApi();
  if (browserStorage) {
    await browserStorage.set({ [key]: value });
    return;
  }
  if (chromeStorage) {
    return new Promise((resolve) => {
      chromeStorage.set({ [key]: value }, () => resolve());
    });
  }
  try {
    globalThis.localStorage?.setItem(
      `${FALLBACK_PREFIX}${key}`,
      JSON.stringify(value),
    );
  } catch {
    // ignore quota errors in private preview
  }
}

export async function removeStorage(
  keys: (keyof ExtensionStorageShape)[],
): Promise<void> {
  const { browserStorage, chromeStorage } = getBrowserApi();
  if (browserStorage) {
    await browserStorage.remove(keys);
    return;
  }
  if (chromeStorage) {
    return new Promise((resolve) => {
      chromeStorage.remove(keys, () => resolve());
    });
  }
  for (const key of keys) {
    try {
      globalThis.localStorage?.removeItem(`${FALLBACK_PREFIX}${key}`);
    } catch {
      // ignore
    }
  }
}

export function onStorageChange<K extends keyof ExtensionStorageShape>(
  key: K,
  handler: (newValue: ExtensionStorageShape[K] | undefined) => void,
): () => void {
  const { onChanged } = getBrowserApi();
  if (onChanged) {
    const listener = (
      changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
      areaName: string,
    ) => {
      if (areaName !== 'local' || !(key in changes)) return;
      handler(changes[key]?.newValue as ExtensionStorageShape[K] | undefined);
    };
    onChanged.addListener(listener);
    return () => onChanged.removeListener?.(listener);
  }
  if (typeof globalThis.addEventListener === 'function') {
    const storageKey = `${FALLBACK_PREFIX}${key}`;
    const listener = (ev: StorageEvent) => {
      if (ev.key !== storageKey) return;
      try {
        handler(
          ev.newValue
            ? (JSON.parse(ev.newValue) as ExtensionStorageShape[K])
            : undefined,
        );
      } catch {
        handler(undefined);
      }
    };
    globalThis.addEventListener('storage', listener);
    return () => globalThis.removeEventListener('storage', listener);
  }
  return () => undefined;
}
