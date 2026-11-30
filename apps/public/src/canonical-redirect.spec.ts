import { canonicalRedirect } from './canonical-redirect';

describe('canonicalRedirect', () => {
  it.each([
    ['/home-workout/', '/home-workout'],
    ['/exercises/', '/exercises'],
    ['/exercises/plank/', '/exercises/plank'],
    ['/home-workout//', '/home-workout'],
    ['/index.html', '/'],
    ['/about/index.html', '/about'],
    ['/about/index.html/', '/about'],
    ['/index.html/', '/'],
  ])('sends %s to %s in one step', (url, target) => {
    expect(canonicalRedirect(url)).toBe(target);
    expect(canonicalRedirect(target)).toBeNull();
  });

  it('keeps the query string as it was sent', () => {
    expect(canonicalRedirect('/daily-english/?utm_source=a&q=b%20c/')).toBe(
      '/daily-english?utm_source=a&q=b%20c/',
    );
    expect(canonicalRedirect('/index.html?goal=english')).toBe(
      '/?goal=english',
    );
  });

  it.each([
    '/',
    '/?utm_source=a',
    '/home-workout',
    '/home-workout?next=/a/',
    '/sitemap.xml',
    '/robots.txt',
    '/index.csr.html',
    '/main-ABC123.js',
  ])('leaves %s alone', (url) => {
    expect(canonicalRedirect(url)).toBeNull();
  });

  it.each([
    '/app/',
    '/app/index.html',
    '/admin/',
    '/api/auth/me/',
    '/authorize/',
    '/token/',
    '/register/',
    '/revoke/',
    '/.well-known/oauth-protected-resource/',
  ])('never rewrites the reserved route %s', (url) => {
    expect(canonicalRedirect(url)).toBeNull();
  });

  it.each([
    '//evil.example/',
    '///evil.example/',
    '/\\evil.example/',
    '//evil.example/index.html',
    'https://evil.example/',
    '*',
  ])('never builds a redirect to another host from %s', (url) => {
    expect(canonicalRedirect(url)).toBeNull();
  });
});
