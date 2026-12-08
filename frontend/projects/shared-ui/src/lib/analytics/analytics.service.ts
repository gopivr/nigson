import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import {
  AnalyticsItem, ConsentChoice, containerId, item, itemsValue, loadContainer, major, push,
  readConsent, safeLocation, setDefaultConsent, trackingExcluded, updateConsent, writeConsent,
} from './tracking';

export interface TrackedProduct {
  id?: string | null; sku?: string | null; name?: string | null; category?: string | null;
  brand?: string | null; priceMinor?: number | null; quantity?: number | null;
}

/** Map a catalogue product (or anything shaped like one) to the analytics item shape. */
export function trackedProduct(p: { id?: string; sku?: string; name?: string; categoryName?: string; brand?: string; priceMinorUnits?: number } | null | undefined, quantity?: number): TrackedProduct {
  return { id: p?.id, sku: p?.sku, name: p?.name, category: p?.categoryName, brand: p?.brand, priceMinor: p?.priceMinorUnits, quantity };
}

/** Map a cart line to the analytics item shape. */
export function trackedLine(l: { skuId?: string; sku?: string; name?: string; categoryName?: string; unitPriceMinorUnits?: number; quantity?: number }): TrackedProduct {
  return { id: l.skuId, sku: l.sku, name: l.name, category: l.categoryName, priceMinor: l.unitPriceMinorUnits, quantity: l.quantity };
}

/**
 * Pushes consent state, SPA page views and GA4 ecommerce/lead events to the GTM data layer.
 * Disabled (no banner, no pushes) when the build carries no GTM container ID.
 */
@Injectable({ providedIn: 'root' })
export class AnalyticsService {
  private readonly doc = inject(DOCUMENT);
  private readonly win = this.doc.defaultView as (Window & { dataLayer?: unknown[] }) | null;
  private readonly storage = (() => { try { return this.win?.localStorage ?? null; } catch { return null; } })();
  private readonly id = containerId(this.doc);

  readonly enabled = !!this.id && !!this.win;
  readonly consent = signal<ConsentChoice | null>(null);
  readonly bannerOpen = signal(false);

  constructor() {
    if (!this.enabled) return;
    const stored = readConsent(this.storage);
    this.consent.set(stored);
    this.bannerOpen.set(!stored);
    setDefaultConsent(this.win!, stored);
    if (!trackingExcluded(this.win!.location.pathname)) loadContainer(this.doc, this.id!);
  }

  choose(choice: ConsentChoice): void {
    if (!this.enabled) return;
    writeConsent(this.storage, choice);
    this.consent.set(choice);
    this.bannerOpen.set(false);
    updateConsent(this.win!, choice);
  }

  openSettings(): void { if (this.enabled) this.bannerOpen.set(true); }

  pageView(url: string): void {
    if (!this.enabled) return;
    const path = url.split(/[?#]/)[0] || '/';
    if (trackingExcluded(path)) return;
    loadContainer(this.doc, this.id!);
    this.emit('page_view', { page_location: safeLocation(this.win!.location.origin + url), page_path: path, page_title: this.doc.title });
  }

  viewItemList(listName: string, products: TrackedProduct[]): void {
    const items = products.slice(0, 50).map((p, index) => ({ ...item(p), index }));
    if (items.length) this.emit('view_item_list', { ecommerce: { item_list_name: listName, items } });
  }

  viewItem(product: TrackedProduct): void { this.ecommerce('view_item', [item({ quantity: 1, ...product })]); }
  addToCart(product: TrackedProduct): void { this.ecommerce('add_to_cart', [item(product)]); }
  removeFromCart(product: TrackedProduct): void { this.ecommerce('remove_from_cart', [item(product)]); }
  viewCart(products: TrackedProduct[]): void { this.ecommerce('view_cart', products.map(item), true); }
  beginCheckout(products: TrackedProduct[]): void { this.ecommerce('begin_checkout', products.map(item)); }
  addShippingInfo(products: TrackedProduct[], tier: string): void { this.ecommerce('add_shipping_info', products.map(item), false, { shipping_tier: tier }); }
  addPaymentInfo(products: TrackedProduct[], paymentType: string): void { this.ecommerce('add_payment_info', products.map(item), false, { payment_type: paymentType }); }

  /** Fires once per order on this browser; reloading the confirmation page does not double count. */
  purchase(order: { id: string; orderNumber?: string | null; totalMinor: number; shippingMinor?: number | null; currency?: string | null }, products: TrackedProduct[]): void {
    if (!this.enabled || !order.id) return;
    const key = 'nigson.purchase.' + order.id;
    try { if (this.storage?.getItem(key)) return; this.storage?.setItem(key, '1'); } catch { /* fall through: best effort */ }
    const shipping = major(order.shippingMinor);
    this.emit('purchase', { ecommerce: {
      transaction_id: order.orderNumber || order.id, currency: order.currency || 'NGN', value: major(order.totalMinor) ?? 0,
      ...(shipping !== undefined ? { shipping } : {}), items: products.map(item),
    } });
  }

  login(): void { this.emit('login', { method: 'keycloak' }); }
  /** Lead events carry only the form type, never what the customer typed. */
  generateLead(form: 'quote' | 'contact' | 'partner' | 'newsletter'): void { this.emit('generate_lead', { lead_type: form }); }

  private ecommerce(event: string, items: AnalyticsItem[], allowEmpty = false, extra: Record<string, unknown> = {}): void {
    if (!items.length && !allowEmpty) return;
    this.emit(event, { ecommerce: { currency: 'NGN', value: itemsValue(items), ...extra, items } });
  }

  private emit(event: string, params: Record<string, unknown>): void {
    if (!this.enabled) return;
    if (this.win!.location.pathname.startsWith('/admin')) return;
    push(this.win!, event, params);
  }
}
