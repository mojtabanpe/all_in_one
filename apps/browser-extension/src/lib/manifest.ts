export type ExtensionTarget = 'chromium' | 'firefox';

export interface ExtensionManifestV3 {
  manifest_version: 3;
  name: string;
  short_name: string;
  version: string;
  description: string;
  default_locale?: string;
  icons: Record<'16' | '32' | '48' | '128', string>;
  action: {
    default_title: string;
    default_icon: Record<'16' | '32' | '48' | '128', string>;
  };
  chrome_url_overrides: {
    newtab: string;
  };
  permissions: string[];
  host_permissions: string[];
  content_scripts: {
    matches: string[];
    js: string[];
    run_at?: 'document_start' | 'document_end' | 'document_idle';
  }[];
  content_security_policy: {
    extension_pages: string;
  };
  background:
    | { service_worker: string; type?: 'module' }
    | { scripts: string[]; type?: 'module' };
  browser_specific_settings?: {
    gecko: {
      id: string;
      strict_min_version: string;
      data_collection_permissions?: {
        required: string[];
      };
    };
  };
}

const ICONS: Record<'16' | '32' | '48' | '128', string> = {
  '16': 'icons/icon-16.png',
  '32': 'icons/icon-32.png',
  '48': 'icons/icon-48.png',
  '128': 'icons/icon-128.png',
};

export const EXTENSION_VERSION = '0.1.1';

export const EXTENSION_CSP =
  "script-src 'self'; object-src 'self'; media-src 'self' blob:";

export function createManifest(
  target: ExtensionTarget,
  version = EXTENSION_VERSION,
): ExtensionManifestV3 {
  const base = {
    manifest_version: 3 as const,
    name: 'Poshtetgarm — تب جدید پشتت‌گرم',
    short_name: 'Poshtetgarm',
    version,
    description:
      'تب جدید فارسی پشتت‌گرم: تقویم شمسی، کارهای امروز و عادت‌ها، پومودورو، مرور سریع انگلیسی، خلاصهٔ سلامت و دستیار هوش مصنوعی.',
    icons: ICONS,
    action: {
      default_title: 'باز کردن تب جدید پشتت‌گرم',
      default_icon: ICONS,
    },
    chrome_url_overrides: {
      newtab: 'newtab.html',
    },
    permissions: ['storage'],
    host_permissions: ['https://poshtetgarm.ir/*'],
    content_scripts: [
      {
        matches: ['https://poshtetgarm.ir/api/extension/connect*'],
        js: ['assets/connect.js'],
        run_at: 'document_end' as const,
      },
    ],
    content_security_policy: {
      extension_pages: EXTENSION_CSP,
    },
  };

  if (target === 'firefox') {
    return {
      ...base,
      background: {
        scripts: ['assets/background.js'],
        type: 'module' as const,
      },
      browser_specific_settings: {
        gecko: {
          id: 'newtab@poshtetgarm.ir',
          strict_min_version: '140.0',
          data_collection_permissions: {
            required: ['none'],
          },
        },
      },
    };
  }

  return {
    ...base,
    background: {
      service_worker: 'assets/background.js',
      type: 'module',
    },
  };
}

export function validateManifest(
  manifest: ExtensionManifestV3,
  target: ExtensionTarget,
): string[] {
  const errors: string[] = [];
  if (manifest.manifest_version !== 3)
    errors.push('manifest_version must be 3');
  if (manifest.chrome_url_overrides?.newtab !== 'newtab.html') {
    errors.push('chrome_url_overrides.newtab must be newtab.html');
  }
  if (!manifest.permissions.includes('storage')) {
    errors.push('permissions must include storage');
  }
  if (!manifest.host_permissions.includes('https://poshtetgarm.ir/*')) {
    errors.push('host_permissions must include https://poshtetgarm.ir/*');
  }
  if (
    manifest.host_permissions.some(
      (h) => h.includes('<all_urls>') || h === '*://*/*',
    )
  ) {
    errors.push('host_permissions must not request broad host access');
  }
  const hasConnectScript = manifest.content_scripts?.some(
    (s) =>
      s.matches.includes('https://poshtetgarm.ir/api/extension/connect*') &&
      s.js.includes('assets/connect.js'),
  );
  if (!hasConnectScript) {
    errors.push('content_scripts must inject assets/connect.js on connect URL');
  }
  const csp = manifest.content_security_policy?.extension_pages ?? '';
  if (!csp.includes("media-src 'self' blob:")) {
    errors.push(
      "content_security_policy.extension_pages must allow media-src 'self' blob:",
    );
  }
  if (target === 'chromium') {
    if (!('service_worker' in manifest.background)) {
      errors.push('chromium manifest must define background.service_worker');
    }
  } else {
    if (!('scripts' in manifest.background)) {
      errors.push('firefox manifest must define background.scripts');
    }
    if (!manifest.browser_specific_settings?.gecko?.id) {
      errors.push(
        'firefox manifest must define browser_specific_settings.gecko.id',
      );
    }
  }
  return errors;
}
