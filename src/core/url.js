/**
 * Browsers guess whether you typed an address or a search. This is a small
 * version of that guess: no spaces, and something that looks like a host.
 * @param {string} input
 */
export function normalize(input) {
  const raw = input.trim();
  if (!raw) throw new TypeError('Type an address first, for example example.com');
  if (/\s/.test(raw)) throw new TypeError(`"${raw}" has a space in it, so a browser would search for it instead of visiting it`);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(withScheme); } catch { throw new TypeError(`"${raw}" is not an address a browser could visit`); }
  if (!/^https?:$/.test(url.protocol)) throw new TypeError(`everybyte speaks http and https, not ${url.protocol}//`);
  if (!/[.:]/.test(url.hostname) && url.hostname !== 'localhost') throw new TypeError(`"${url.hostname}" has no dot in it, so a browser would search for it instead of visiting it`);
  return url;
}

/**
 * Cut an address into the parts each layer below will need. A part that was not
 * typed, but filled in by the browser, is `implied`.
 * @param {string} input
 */
export function dissect(input) {
  const url = normalize(input);
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim());
  const path = /^[^/?#]*[/]/.test(input.trim().replace(/^[^/]*:\/\//, ''));
  const part = (key, text, typed) => ({ key, text: typed ? text : '', implied: typed ? undefined : text });
  const parts = [
    part('url.scheme', url.protocol.slice(0, -1), scheme),
    part('url.sep', '://', scheme),
    { key: 'url.host', text: url.hostname },
    part('url.port', `:${port}`, !!url.port),
    part('url.path', url.pathname, path),
    { key: 'url.query', text: url.search },
    { key: 'url.hash', text: url.hash },
  ].filter((p) => p.text || p.implied);
  return { url, href: url.href, host: url.hostname, port, secure: url.protocol === 'https:', path: url.pathname + url.search, parts };
}
