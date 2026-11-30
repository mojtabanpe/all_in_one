/** First path segments that belong to the other apps, the api or the OAuth flow: never rewritten here. */
const RESERVED =
  /^\/(?:app|admin|api|authorize|token|register|revoke|\.well-known)(?:\/|$)/;

/**
 * The one address of a public page asked for as a duplicate (`/page/`, `/page/index.html`, `/index.html`),
 * with the query string untouched, or `null` when the URL needs no redirect. The result is relative, so the
 * redirect keeps the visitor's scheme and host.
 */
export const canonicalRedirect = (originalUrl: string): string | null => {
  const queryStart = originalUrl.indexOf('?');
  const path = queryStart < 0 ? originalUrl : originalUrl.slice(0, queryStart);
  // A browser reads a `Location` that starts with `//` or `/\` as another host.
  if (!/^\/(?![/\\])/.test(path) || RESERVED.test(path)) return null;

  // Until nothing changes, so a combined form such as `/page/index.html/` takes a single hop.
  let target = path;
  let previous: string;
  do {
    previous = target;
    target =
      target.replace(/(?<=.)\/+$/, '').replace(/\/index\.html$/, '') || '/';
  } while (target !== previous);

  if (target === path) return null;
  return queryStart < 0 ? target : target + originalUrl.slice(queryStart);
};
