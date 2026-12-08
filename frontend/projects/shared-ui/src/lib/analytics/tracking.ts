/**
 * Framework-free Google Tag Manager plumbing: consent state, the data layer and
 * GA4 ecommerce payloads. No customer identifiers (name, email, phone, address)
 * are ever pushed; GTM decides which platforms receive each event.
 */

export interface ConsentChoice { analytics: boolean; marketing: boolean; }
interface StoredConsent extends ConsentChoice { v: 1; at: string; }

export const CONSENT_STORAGE_KEY = 'nigson.consent';
/** How long a choice is remembered before the banner asks again. Review with the privacy owner. */
export const CONSENT_MAX_AGE_DAYS = 180;
const GTM_ID = /^GTM-[A-Z0-9]{4,12}$/;
/** Query parameters kept on page_location for campaign attribution; everything else is dropped. */
const ATTRIBUTION_PARAMS = /^(utm_[a-z_]+|gclid|gbraid|wbraid|fbclid|ttclid|ScCid|sccid)$/;

type Win = { dataLayer?: unknown[] };

export function dataLayer(win: Win): unknown[] {
  return (win.dataLayer = win.dataLayer ?? []);
}

/** gtag() must push a real Arguments object, not an array, for Consent Mode commands. */
function gtag(win: Win, ...args: unknown[]): void {
  const layer = dataLayer(win);
  (function (this: unknown) { layer.push(arguments); }).apply(null, args as []);
}

export function consentSignals(choice: ConsentChoice): Record<string, 'granted' | 'denied'> {
  const ads = choice.marketing ? 'granted' : 'denied';
  return { analytics_storage: choice.analytics ? 'granted' : 'denied', ad_storage: ads, ad_user_data: ads, ad_personalization: ads };
}

export function readConsent(storage: Storage | null | undefined, now = Date.now()): ConsentChoice | null {
  try {
    const raw = storage?.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as StoredConsent;
    const at = Date.parse(value?.at);
    if (value?.v !== 1 || typeof value.analytics !== 'boolean' || typeof value.marketing !== 'boolean' || !Number.isFinite(at)) return null;
    if (now - at > CONSENT_MAX_AGE_DAYS * 24 * 60 * 60 * 1000) return null;
    return { analytics: value.analytics, marketing: value.marketing };
  } catch {
    return null;
  }
}

export function writeConsent(storage: Storage | null | undefined, choice: ConsentChoice, now = new Date()): void {
  try { storage?.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: 1, analytics: choice.analytics, marketing: choice.marketing, at: now.toISOString() } satisfies StoredConsent)); }
  catch { /* storage unavailable: the banner simply asks again next visit */ }
}

/** Consent Mode v2: everything optional starts denied until the customer chooses. */
export function setDefaultConsent(win: Win, stored: ConsentChoice | null): void {
  gtag(win, 'consent', 'default', { ...consentSignals({ analytics: false, marketing: false }), functionality_storage: 'granted', security_storage: 'granted', wait_for_update: 500 });
  if (stored) updateConsent(win, stored);
}

export function updateConsent(win: Win, choice: ConsentChoice): void {
  gtag(win, 'consent', 'update', consentSignals(choice));
  dataLayer(win).push({ event: 'nigson_consent_update', consent_analytics: choice.analytics, consent_marketing: choice.marketing });
}

export function containerId(doc: Document): string | null {
  const value = doc.querySelector('meta[name="gtm-container-id"]')?.getAttribute('content')?.trim() ?? '';
  return GTM_ID.test(value) ? value : null;
}

/** Inject the GTM container once. Consent defaults must already be in the data layer. */
export function loadContainer(doc: Document, id: string): boolean {
  const win = doc.defaultView as Win | null;
  if (!win || doc.querySelector('script[data-nigson-gtm]')) return false;
  dataLayer(win).push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  const script = doc.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(id);
  script.setAttribute('data-nigson-gtm', id);
  doc.head.appendChild(script);
  return true;
}

/** Strip identifiers (order ids, auth codes, search terms) from a URL, keeping campaign parameters. */
export function safeLocation(href: string): string {
  try {
    const url = new URL(href);
    const kept = new URLSearchParams();
    url.searchParams.forEach((value, key) => { if (ATTRIBUTION_PARAMS.test(key)) kept.append(key, value); });
    const query = kept.toString();
    return url.origin + url.pathname + (query ? '?' + query : '');
  } catch {
    return '';
  }
}

export function trackingExcluded(path: string): boolean {
  return path.startsWith('/admin') || path.startsWith('/auth/callback') || path.startsWith('/bff');
}

export interface AnalyticsItem {
  item_id: string;
  item_name: string;
  item_category?: string;
  item_brand?: string;
  price?: number;
  quantity?: number;
}

/** Kobo to naira, rounded to two decimals; undefined stays undefined. */
export function major(minor: number | null | undefined): number | undefined {
  return typeof minor === 'number' && Number.isFinite(minor) ? Math.round(minor) / 100 : undefined;
}

export function item(input: { id?: string | null; sku?: string | null; name?: string | null; category?: string | null; brand?: string | null; priceMinor?: number | null; quantity?: number | null }): AnalyticsItem {
  const result: AnalyticsItem = { item_id: String(input.sku || input.id || 'unknown'), item_name: String(input.name || input.sku || 'Product') };
  if (input.category) result.item_category = input.category;
  if (input.brand) result.item_brand = input.brand;
  const price = major(input.priceMinor);
  if (price !== undefined && price > 0) result.price = price;
  if (input.quantity != null && Number.isFinite(input.quantity) && input.quantity > 0) result.quantity = input.quantity;
  return result;
}

export function itemsValue(items: AnalyticsItem[]): number {
  return Math.round(items.reduce((sum, i) => sum + (i.price ?? 0) * (i.quantity ?? 1), 0) * 100) / 100;
}

/** Push an event; ecommerce events clear the previous ecommerce object first, as GA4 requires. */
export function push(win: Win, event: string, params: Record<string, unknown> = {}): void {
  const layer = dataLayer(win);
  if ('ecommerce' in params) layer.push({ ecommerce: null });
  layer.push({ event, ...params });
}
