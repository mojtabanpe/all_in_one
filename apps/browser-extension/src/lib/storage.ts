import type { ExtensionNewTabSummary } from './api';
import type { PomodoroState } from './pomodoro';

export type ThemePreference = 'light' | 'dark';

export interface ExtensionStorageShape {
  token?: string | null;
  theme?: ThemePreference;
  pomodoro?: PomodoroState;
  cachedSummary?: ExtensionNewTabSummary | null;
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

const FALLBACK_PREFIX = 'poshtetgarm_ext_';

function getBrowserApi(): {
  browserStorage?: BrowserStorageArea;
  chromeStorage?: ChromeStorageArea;
} {
  const g = globalThis as unknown as {
    browser?: { storage?: { local?: BrowserStorageArea } };
    chrome?: { storage?: { local?: ChromeStorageArea } };
  };
  if (g.browser?.storage?.local) {
    return { browserStorage: g.browser.storage.local };
  }
  if (g.chrome?.storage?.local) {
    return { chromeStorage: g.chrome.storage.local };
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
