import { describe, expect, it } from 'vitest';
import { pageMeta, summary } from './page-meta';

describe('page titles', () => {
  it('gives every shopper page a descriptive title instead of "Shell"', () => {
    expect(pageMeta('/').title).toBe('Nigson | Phone accessories, power solutions & FMCG');
    expect(pageMeta('/products?q=charger').title).toBe('Shop all products | Nigson');
    expect(pageMeta('/support/shipping').title).toBe('Shipping and delivery | Nigson');
    expect(pageMeta('/insights/some-post').title).toBe('Insights | Nigson');
    expect(pageMeta('/auth/login').title).toBe('Sign in | Nigson');
    expect(pageMeta('/account/orders/1').title).toBe('My account | Nigson');
    expect(pageMeta('/cart/').title).toBe('Your cart | Nigson');
  });

  it('always supplies a meta description', () => {
    for (const path of ['/', '/products', '/about', '/checkout', '/x']) expect(pageMeta(path).description.length).toBeGreaterThan(40);
  });

  it('marks unknown paths as not found and not indexable', () => {
    expect(pageMeta('/this-page-does-not-exist-xyz')).toMatchObject({ title: 'Page not found | Nigson', noindex: true });
    expect(pageMeta('/products').noindex).toBeUndefined();
  });

  it('trims descriptions on a word boundary without markup', () => {
    expect(summary('<p>Short   text</p>')).toBe('Short text');
    const long = summary('word '.repeat(80));
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('…')).toBe(true);
  });
});
