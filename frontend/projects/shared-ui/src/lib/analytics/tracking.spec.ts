import { describe, expect, it, beforeEach } from 'vitest';
import {
  CONSENT_STORAGE_KEY, consentSignals, containerId, item, itemsValue, loadContainer, major, push,
  readConsent, safeLocation, setDefaultConsent, trackingExcluded, updateConsent, writeConsent,
} from './tracking';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

describe('consent storage', () => {
  it('round-trips a choice and expires it after 180 days', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const at = new Date('2026-01-01T00:00:00Z');
    writeConsent(storage, { analytics: true, marketing: false }, at);
    expect(readConsent(storage, at.getTime() + 1000)).toEqual({ analytics: true, marketing: false });
    expect(readConsent(storage, at.getTime() + 181 * 86_400_000)).toBeNull();
  });

  it('ignores malformed or foreign values', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    storage.setItem(CONSENT_STORAGE_KEY, '{not json');
    expect(readConsent(storage)).toBeNull();
    storage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: 2, analytics: true, marketing: true, at: new Date().toISOString() }));
    expect(readConsent(storage)).toBeNull();
    expect(readConsent(null)).toBeNull();
  });

  it('maps choices to Consent Mode v2 signals', () => {
    expect(consentSignals({ analytics: true, marketing: false })).toEqual({
      analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
    });
  });
});

describe('data layer', () => {
  let win: any;
  beforeEach(() => { win = {}; });

  it('pushes denied defaults as gtag arguments, then the stored choice', () => {
    setDefaultConsent(win, { analytics: true, marketing: true });
    const [defaults, update] = win.dataLayer;
    expect(Array.isArray(defaults)).toBe(false);
    expect(Array.from(defaults as ArrayLike<unknown>).slice(0, 2)).toEqual(['consent', 'default']);
    expect((defaults as any)[2]).toMatchObject({ ad_storage: 'denied', analytics_storage: 'denied', security_storage: 'granted', wait_for_update: 500 });
    expect(Array.from(update as ArrayLike<unknown>).slice(0, 2)).toEqual(['consent', 'update']);
    expect((update as any)[2]).toMatchObject({ ad_storage: 'granted', analytics_storage: 'granted' });
  });

  it('announces consent changes as an event GTM can trigger on', () => {
    updateConsent(win, { analytics: false, marketing: true });
    expect(win.dataLayer.at(-1)).toEqual({ event: 'nigson_consent_update', consent_analytics: false, consent_marketing: true });
  });

  it('clears the previous ecommerce object before an ecommerce event', () => {
    push(win, 'view_item', { ecommerce: { items: [] } });
    push(win, 'login', { method: 'keycloak' });
    expect(win.dataLayer).toEqual([{ ecommerce: null }, { event: 'view_item', ecommerce: { items: [] } }, { event: 'login', method: 'keycloak' }]);
  });
});

describe('container', () => {
  it('accepts only real container IDs from the meta tag', () => {
    const meta = (content: string) => ({ querySelector: () => ({ getAttribute: () => content }) }) as unknown as Document;
    expect(containerId(meta('GTM-AB12CD3'))).toBe('GTM-AB12CD3');
    expect(containerId(meta('__NIGSON_GTM_CONTAINER_ID__'))).toBeNull();
    expect(containerId(meta(''))).toBeNull();
    expect(containerId(meta('GTM-x"><script>'))).toBeNull();
  });

  it('injects gtm.js once', () => {
    const appended: any[] = [];
    const win: any = {};
    const doc: any = {
      defaultView: win,
      querySelector: () => appended[0] ?? null,
      createElement: () => ({ setAttribute(k: string, v: string) { this[k] = v; } }),
      head: { appendChild: (s: any) => appended.push(s) },
    };
    expect(loadContainer(doc, 'GTM-AB12CD3')).toBe(true);
    expect(loadContainer(doc, 'GTM-AB12CD3')).toBe(false);
    expect(appended).toHaveLength(1);
    expect(appended[0].src).toBe('https://www.googletagmanager.com/gtm.js?id=GTM-AB12CD3');
    expect(win.dataLayer[0]).toMatchObject({ event: 'gtm.js' });
  });
});

describe('privacy helpers', () => {
  it('keeps campaign parameters and drops everything else from page_location', () => {
    expect(safeLocation('https://nigson.com/checkout/success?id=ord-1&method=cod&utm_source=tiktok&ttclid=x#top'))
      .toBe('https://nigson.com/checkout/success?utm_source=tiktok&ttclid=x');
    expect(safeLocation('https://nigson.com/products?q=john%40example.com')).toBe('https://nigson.com/products');
  });

  it('never tracks admin or auth callback pages', () => {
    expect(trackingExcluded('/admin/orders')).toBe(true);
    expect(trackingExcluded('/auth/callback')).toBe(true);
    expect(trackingExcluded('/shop')).toBe(false);
  });
});

describe('ecommerce items', () => {
  it('converts kobo to naira and omits missing fields', () => {
    expect(major(1_250_050)).toBe(12500.5);
    expect(major(undefined)).toBeUndefined();
    expect(item({ id: 'sku-uuid', sku: 'ABC-1', name: 'Cable', category: 'Accessories', priceMinor: 250000, quantity: 2 }))
      .toEqual({ item_id: 'ABC-1', item_name: 'Cable', item_category: 'Accessories', price: 2500, quantity: 2 });
    expect(item({ id: 'sku-uuid' })).toEqual({ item_id: 'sku-uuid', item_name: 'Product' });
  });

  it('sums value from price and quantity', () => {
    expect(itemsValue([{ item_id: 'a', item_name: 'A', price: 10.1, quantity: 3 }, { item_id: 'b', item_name: 'B', price: 5 }])).toBe(35.3);
  });
});
