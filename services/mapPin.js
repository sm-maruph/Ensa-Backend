import { check } from '../helpers/error.js';

// Resolve only Google's short code. Never follow redirects or request user-supplied hosts.
export async function resolveMapLink(code, get = fetch) {
  check(typeof code === 'string' && /^[A-Za-z0-9_-]{4,100}$/.test(code), 400, 'INVALID_MAP_CODE');
  let url;
  try {
    const response = await get('https://maps.app.goo.gl/' + code, {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400 && response.headers.has('location'))
      url = new URL(response.headers.get('location'));
  } catch {
    check(false, 502, 'MAP_UNAVAILABLE');
  }
  check(
    url &&
      ['https://www.google.com', 'https://google.com', 'https://maps.google.com'].includes(url.origin) &&
      !url.username &&
      !url.password,
    422,
    'NO_MAP_PIN',
  );
  // The client already parses full place links. Strip tracking and sharing parameters.
  const place = new URL(url.origin + url.pathname);
  for (const key of ['q', 'query', 'destination']) {
    if (url.searchParams.has(key)) place.searchParams.set(key, url.searchParams.get(key));
  }
  return { url: place.href };
}
