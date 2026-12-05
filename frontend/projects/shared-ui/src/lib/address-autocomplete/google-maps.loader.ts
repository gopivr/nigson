/**
 * Loads the Google Maps JavaScript API once, using the public browser key the
 * release build writes into <meta name="google-maps-browser-key">. Without a
 * key address search is unavailable and callers fall back to typed addresses; nothing
 * is faked.
 */
const KEY_PATTERN = /^[A-Za-z0-9_-]{20,100}$/;
let loading: Promise<any | null> | null = null;

export function googleMapsBrowserKey(doc: Document = document): string | null {
  const value = doc.querySelector('meta[name="google-maps-browser-key"]')?.getAttribute('content')?.trim() ?? '';
  // The unreplaced build placeholder (local and dev builds) is not a key.
  return KEY_PATTERN.test(value) && !value.startsWith('__') ? value : null;
}

export function loadGoogleMaps(doc: Document = document): Promise<any | null> {
  const w = doc.defaultView as any;
  if (w?.google?.maps?.importLibrary) return Promise.resolve(w.google.maps);
  const key = googleMapsBrowserKey(doc);
  if (!key || !w) return Promise.resolve(null);
  if (loading) return loading;
  loading = new Promise(resolve => {
    const callback = '__nigsonMapsReady';
    w[callback] = () => resolve(w.google?.maps ?? null);
    const script = doc.createElement('script');
    const params = new URLSearchParams({ key, v: 'weekly', libraries: 'places', loading: 'async', region: 'NG', callback });
    script.src = 'https://maps.googleapis.com/maps/api/js?' + params.toString();
    script.async = true;
    script.onerror = () => { loading = null; resolve(null); };
    doc.head.appendChild(script);
  });
  return loading;
}

/** Test hook: forget a previous load attempt. */
export function resetGoogleMapsLoader(): void { loading = null; }
