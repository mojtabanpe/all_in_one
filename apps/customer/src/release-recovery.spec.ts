import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const html = readFileSync('apps/customer/src/index.html', 'utf8');
const recoveryScript = html.match(
  /<script id="customer-release-recovery">([\s\S]*?)<\/script>/,
);
if (!recoveryScript)
  throw new Error('Customer release recovery script missing');
const [, script] = recoveryScript;

function boot(url: string, storage = new Map<string, string>(), online = true) {
  const listeners = new Map<string, (event: unknown) => void>();
  const location = Object.assign(new URL(url), { replace: vi.fn() });
  const history = { state: { source: 'test' }, replaceState: vi.fn() };
  const notice = { hidden: true };
  class ModuleScript {
    readonly src = 'https://app.example/app/main-old.js';
    readonly type = 'module';
  }
  runInNewContext(script, {
    URL,
    location,
    history,
    navigator: { onLine: online },
    sessionStorage: {
      getItem: storage.get.bind(storage),
      setItem: storage.set.bind(storage),
    },
    HTMLScriptElement: ModuleScript,
    window: {
      addEventListener: (type: string, handler: (event: unknown) => void) =>
        listeners.set(type, handler),
    },
    document: {
      baseURI: 'https://app.example/app/',
      getElementById: () => notice,
      querySelector: () => ({ childElementCount: 0 }),
    },
  });
  return {
    location,
    history,
    notice,
    failEntry: () => listeners.get('error')?.({ target: new ModuleScript() }),
    failRoute: (detail: string) =>
      listeners.get('customer-route-chunk-error')?.({ detail }),
  };
}

describe('customer release recovery', () => {
  it('retries a failed entry once and preserves the original application URL', () => {
    const url = 'https://app.example/app/noche?tab=travel#results';
    const storage = new Map<string, string>();
    const old = boot(url, storage);
    old.failEntry();
    old.failEntry();
    expect(old.location.replace).toHaveBeenCalledTimes(1);
    const retryUrl = old.location.replace.mock.calls[0][0];
    expect(new URL(retryUrl).searchParams.get('ngsw-bypass')).toMatch(
      /^customer-recovery-\d+$/,
    );

    const next = boot(retryUrl, storage);
    expect(next.history.replaceState).toHaveBeenCalledWith(
      next.history.state,
      '',
      url,
    );
    next.failEntry();
    expect(next.location.replace).not.toHaveBeenCalled();
    expect(next.notice.hidden).toBe(false);
  });

  it('recovers the failed route URL and ignores cross-origin targets', () => {
    const tab = boot('https://app.example/app/');
    tab.failRoute('https://other.example/app/noche');
    expect(tab.location.replace).not.toHaveBeenCalled();
    tab.failRoute('/app/noche/borderless');
    expect(new URL(tab.location.replace.mock.calls[0][0]).pathname).toBe(
      '/app/noche/borderless',
    );
  });

  it('keeps offline users on their existing page', () => {
    const tab = boot('https://app.example/app/noche', new Map(), false);
    tab.failEntry();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(tab.notice.hidden).toBe(false);
  });

  it('allows an old recovered tab to recover again on a later release', () => {
    const previous = Date.now() - 60_000;
    const tab = boot(
      `https://app.example/app/noche?ngsw-bypass=customer-recovery-${previous}`,
    );
    tab.failRoute('/app/noche/borderless');
    expect(tab.location.replace).toHaveBeenCalledTimes(1);
  });
});
