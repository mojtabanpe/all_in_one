import { createManifest, validateManifest } from './manifest';

describe('MV3 extension manifests', () => {
  it('produces a valid Chrome/Edge MV3 manifest without broad host permissions', () => {
    const manifest = createManifest('chromium', '1.0.0');
    expect(validateManifest(manifest, 'chromium')).toEqual([]);
    expect('service_worker' in manifest.background).toBe(true);
    expect(manifest.browser_specific_settings).toBeUndefined();
    expect(manifest.chrome_url_overrides.newtab).toBe('newtab.html');
    expect(manifest.host_permissions).toEqual(['https://poshtetgarm.ir/*']);
  });

  it('produces a valid Firefox MV3 manifest with gecko settings', () => {
    const manifest = createManifest('firefox', '1.0.0');
    expect(validateManifest(manifest, 'firefox')).toEqual([]);
    expect('scripts' in manifest.background).toBe(true);
    expect(manifest.browser_specific_settings?.gecko.id).toBe(
      'newtab@poshtetgarm.ir',
    );
  });
});
