import {
  createManifest,
  EXTENSION_VERSION,
  validateManifest,
} from './manifest';

describe('MV3 extension manifests', () => {
  it('produces a valid Chrome/Edge MV3 manifest with blob media CSP and no broad hosts', () => {
    const manifest = createManifest('chromium');
    expect(validateManifest(manifest, 'chromium')).toEqual([]);
    expect(manifest.version).toBe(EXTENSION_VERSION);
    expect('service_worker' in manifest.background).toBe(true);
    expect(manifest.browser_specific_settings).toBeUndefined();
    expect(manifest.chrome_url_overrides.newtab).toBe('newtab.html');
    expect(manifest.host_permissions).toEqual(['https://poshtetgarm.ir/*']);
    expect(manifest.content_security_policy.extension_pages).toContain(
      "media-src 'self' blob:",
    );
  });

  it('produces a valid Firefox MV3 manifest with gecko settings and blob media CSP', () => {
    const manifest = createManifest('firefox');
    expect(validateManifest(manifest, 'firefox')).toEqual([]);
    expect(manifest.version).toBe(EXTENSION_VERSION);
    expect('scripts' in manifest.background).toBe(true);
    expect(manifest.browser_specific_settings?.gecko.id).toBe(
      'newtab@poshtetgarm.ir',
    );
    expect(manifest.content_security_policy.extension_pages).toContain(
      "media-src 'self' blob:",
    );
  });

  it('rejects a manifest whose CSP omits media-src blob:', () => {
    const broken = createManifest('chromium');
    broken.content_security_policy.extension_pages =
      "script-src 'self'; object-src 'self'";
    expect(validateManifest(broken, 'chromium')).toContain(
      "content_security_policy.extension_pages must allow media-src 'self' blob:",
    );
  });
});
