import { describe, expect, it, beforeEach } from 'vitest';
import { placeAddress, coverageLabel } from './address-fields';
import { googleMapsBrowserKey, loadGoogleMaps, resetGoogleMapsLoader } from './google-maps.loader';

describe('placeAddress', () => {
  it('builds Nigson fields from new Places address components', () => {
    expect(placeAddress([
      { longText: '12', types: ['street_number'] },
      { longText: 'Admiralty Way', types: ['route'] },
      { longText: 'Lekki Phase 1', types: ['sublocality_level_1', 'sublocality'] },
      { longText: 'Lekki', types: ['locality'] },
      { longText: 'Lagos State', types: ['administrative_area_level_1'] },
      { longText: '106104', types: ['postal_code'] },
    ])).toEqual({ line1: '12 Admiralty Way, Lekki Phase 1', city: 'Lekki', region: 'Lagos', postalCode: '106104' });
  });

  it('falls back to the estate or area when there is no street number, and to the LGA for the city', () => {
    expect(placeAddress([
      { long_name: 'Gwarinpa Estate', types: ['premise'] },
      { long_name: 'Abuja Municipal Area Council', types: ['administrative_area_level_2'] },
      { long_name: 'Federal Capital Territory', types: ['administrative_area_level_1'] },
    ])).toEqual({ line1: 'Gwarinpa Estate', city: 'Abuja Municipal Area Council', region: 'Federal Capital Territory', postalCode: '' });
    expect(placeAddress(null)).toEqual({ line1: '', city: '', region: '', postalCode: '' });
  });
});

describe('google maps loader', () => {
  beforeEach(() => { resetGoogleMapsLoader(); document.head.querySelectorAll('meta[name="google-maps-browser-key"], script').forEach(n => n.remove()); });

  const meta = (content: string) => { const m = document.createElement('meta'); m.name = 'google-maps-browser-key'; m.content = content; document.head.appendChild(m); };

  it('is unavailable without a configured key and loads nothing', async () => {
    meta('');
    expect(googleMapsBrowserKey()).toBeNull();
    await expect(loadGoogleMaps()).resolves.toBeNull();
    expect(document.head.querySelector('script[src*="maps.googleapis.com"]')).toBeNull();
  });

  it('treats the unreplaced build placeholder as no key', () => {
    meta('__NIGSON_GOOGLE_MAPS_BROWSER_KEY__');
    expect(googleMapsBrowserKey()).toBeNull();
  });

  it('rejects a malformed key', () => {
    meta('not a key"><script>');
    expect(googleMapsBrowserKey()).toBeNull();
  });

  it('loads the Maps script once for Nigeria with the configured key', () => {
    meta('AIzaSyTESTONLY_000000000000000000000');
    void loadGoogleMaps(); void loadGoogleMaps();
    const scripts = document.head.querySelectorAll('script[src*="maps.googleapis.com"]');
    expect(scripts.length).toBe(1);
    const url = new URL((scripts[0] as HTMLScriptElement).src);
    expect(url.searchParams.get('key')).toBe('AIzaSyTESTONLY_000000000000000000000');
    expect(url.searchParams.get('libraries')).toBe('places');
    expect(url.searchParams.get('region')).toBe('NG');
  });
});

describe('coverageLabel', () => {
  it('gives customer text for each coverage result', () => {
    expect(coverageLabel('DELIVERABLE')).toBe('PandaGo delivers here');
    expect(coverageLabel('NOT_SERVICEABLE')).toBe('Outside our delivery area');
    expect(coverageLabel('NOT_LOCATED')).toContain('address search');
  });
});
