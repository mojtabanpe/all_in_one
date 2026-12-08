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
  content_security_policy: {
    extension_pages: string;
  };
  background:
    { service_worker: string; type?: 'module' } | { scripts: string[] };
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

export function createManifest(
  target: ExtensionTarget,
  version = '1.0.0',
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
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
  };

  if (target === 'firefox') {
    return {
      ...base,
      background: {
        scripts: ['assets/background.js'],
      },
      browser_specific_settings: {
        gecko: {
          id: 'newtab@poshtetgarm.ir',
          strict_min_version: '121.0',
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
