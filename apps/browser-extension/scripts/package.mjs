import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const extRoot = resolve(__dirname, '..');
const repoRoot = resolve(extRoot, '../..');
const distRoot = resolve(repoRoot, 'dist/apps/browser-extension');
const bundleDir = resolve(distRoot, 'bundle');
const fontSrc = resolve(
  repoRoot,
  'libs/shared/packages/ui/src/styles/fonts/vazirmatn-variable.woff2',
);
const iconsSrc = resolve(extRoot, 'assets/icons');

const metaJson = JSON.parse(
  readFileSync(resolve(extRoot, 'manifest-meta.json'), 'utf8'),
);
const version = metaJson.version || '0.1.1';

// 1. Build shared UI + background bundle with Vite
rmSync(distRoot, { recursive: true, force: true });
execFileSync(
  'pnpm',
  [
    'exec',
    'vite',
    'build',
    '--config',
    'apps/browser-extension/vite.config.ts',
  ],
  {
    cwd: repoRoot,
    stdio: 'inherit',
  },
);

// 2. Build Chromium (Chrome/Edge) and Firefox MV3 packages
const targets = ['chromium', 'firefox'];

function buildManifest(target) {
  const icons = {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  };
  const base = {
    manifest_version: 3,
    name: 'Poshtetgarm — تب جدید پشتت‌گرم',
    short_name: 'Poshtetgarm',
    version,
    description:
      'تب جدید فارسی پشتت‌گرم: تقویم شمسی، کارهای امروز و عادت‌ها، پومودورو، مرور سریع انگلیسی، خلاصهٔ سلامت و دستیار هوش مصنوعی.',
    icons,
    action: {
      default_title: 'باز کردن تب جدید پشتت‌گرم',
      default_icon: icons,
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
        run_at: 'document_end',
      },
    ],
    content_security_policy: {
      extension_pages:
        "script-src 'self'; object-src 'self'; media-src 'self' blob:",
    },
  };

  if (target === 'firefox') {
    return {
      ...base,
      background: {
        scripts: ['assets/background.js'],
        type: 'module',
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

for (const target of targets) {
  const outDir = resolve(distRoot, target);
  mkdirSync(resolve(outDir, 'fonts'), { recursive: true });
  mkdirSync(resolve(outDir, 'icons'), { recursive: true });

  cpSync(bundleDir, outDir, { recursive: true });
  cpSync(fontSrc, resolve(outDir, 'fonts/vazirmatn-variable.woff2'));
  cpSync(iconsSrc, resolve(outDir, 'icons'), { recursive: true });

  const manifest = buildManifest(target);
  writeFileSync(
    resolve(outDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  // Verify every declared file exists
  for (const rel of [
    'manifest.json',
    'newtab.html',
    'assets/newtab.js',
    'assets/background.js',
    'assets/connect.js',
    'fonts/vazirmatn-variable.woff2',
    'icons/icon-16.png',
    'icons/icon-32.png',
    'icons/icon-48.png',
    'icons/icon-128.png',
  ]) {
    if (!existsSync(resolve(outDir, rel))) {
      throw new Error(`Missing required extension file in ${target}: ${rel}`);
    }
  }

  // Create zip archive using Python zipfile (available on Ubuntu CI and macOS/Linux)
  const zipPath = resolve(distRoot, `poshtetgarm-newtab-${target}.zip`);
  execFileSync(
    'python3',
    [
      '-c',
      `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk(src):
        for name in sorted(files):
            full = os.path.join(root, name)
            rel = os.path.relpath(full, src)
            zf.write(full, rel)
`,
      outDir,
      zipPath,
    ],
    { stdio: 'inherit' },
  );
  console.log(`Built ${target} extension package: ${zipPath}`);
}
