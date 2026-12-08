/**
 * Standalone content script injected ONLY on `https://poshtetgarm.ir/api/extension/connect*`.
 * Keeps zero ES module imports so both Chromium and Firefox MV3 run it as a classic script.
 */
(() => {
  const container = document.getElementById('poshtetgarm-extension-connect');
  if (!container) return;

  const code = container.getAttribute('data-code') ?? '';
  const state = container.getAttribute('data-state') ?? '';
  container.removeAttribute('data-code');
  container.removeAttribute('data-state');

  const statusEl = document.getElementById('connect-status');
  const setStatus = (text: string) => {
    if (statusEl) statusEl.textContent = text;
  };

  if (!code || !state) {
    setStatus('اطلاعات اتصال ناقص است؛ لطفاً از تب جدید دوباره تلاش کنید.');
    return;
  }

  interface RuntimeLike {
    sendMessage(
      message: unknown,
      callback?: (response?: { ok?: boolean; error?: string }) => void,
    ): Promise<{ ok?: boolean; error?: string }> | void;
  }

  const g = globalThis as unknown as {
    browser?: { runtime?: RuntimeLike };
    chrome?: { runtime?: RuntimeLike };
  };

  const payload = {
    type: 'POSHTETGARM_CONNECT_CODE',
    code,
    state,
  };

  const onResult = (response?: { ok?: boolean; error?: string } | void) => {
    if (response && response.ok) {
      setStatus(
        'اتصال به افزونهٔ پشتت‌گرم با موفقیت انجام شد. می‌توانید به تب جدید برگردید.',
      );
    } else {
      setStatus(
        (response && response.error) ||
          'تکمیل اتصال ناموفق بود؛ لطفاً از تب جدید دوباره تلاش کنید.',
      );
    }
  };

  if (g.browser?.runtime?.sendMessage) {
    Promise.resolve(g.browser.runtime.sendMessage(payload))
      .then(onResult)
      .catch(() => onResult(undefined));
    return;
  }

  if (g.chrome?.runtime?.sendMessage) {
    g.chrome.runtime.sendMessage(payload, onResult);
  }
})();
