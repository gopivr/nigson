import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SessionService } from './session.service';
import { ApiErrorsService } from './api-errors.service';
import { CartService } from './cart.service';

const CSRF = 'g'.repeat(43);
function session(read: any, guest: any = of({ authenticated: false, guest: true, partyId: null, roles: [], organizationMemberships: [], csrfToken: CSRF })) {
  const http = { get: vi.fn(() => of(read)), post: vi.fn(() => guest) };
  const errors = { report: vi.fn(), clear: () => {}, describe: () => 'failed' };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, { provide: ApiErrorsService, useValue: errors }, { provide: SessionService, useFactory: () => new SessionService() }] });
  return { s: injector.get(SessionService), http, errors };
}

describe('Guest checkout session (ADR-037)', () => {
  it('starts one guest session for a visitor and keeps its CSRF token without signing in', async () => {
    const { s, http } = session({ authenticated: false });
    await firstValueFrom(s.loadSession());
    expect(s.canShop()).toBe(false);
    const [first, second] = await Promise.all([firstValueFrom(s.ensureShopper()), firstValueFrom(s.ensureShopper())]);
    expect(first && second).toBe(true);
    expect(http.post).toHaveBeenCalledOnce();
    expect(http.post.mock.calls[0][0]).toContain('/bff/guest');
    expect(http.post.mock.calls[0][1]).toEqual({});
    expect(s.guest()).toBe(true);
    expect(s.authenticated()).toBe(false);
    expect(s.csrfToken()).toBe(CSRF);
    expect(s.roles()).toEqual([]);
  });

  it('reuses a signed-in session instead of starting a guest one', async () => {
    const { s, http } = session({ authenticated: true, partyId: 'p1', roles: ['CUSTOMER'], csrfToken: CSRF });
    await firstValueFrom(s.loadSession());
    expect(await firstValueFrom(s.ensureShopper())).toBe(true);
    expect(http.post).not.toHaveBeenCalled();
    expect(s.guest()).toBe(false);
  });

  it('reports a refused guest start (for example the admission budget) and stays without a session', async () => {
    const { s, errors } = session({ authenticated: false }, throwError(() => ({ status: 429, error: { code: 'RATE_LIMITED' } })));
    await firstValueFrom(s.loadSession());
    expect(await firstValueFrom(s.ensureShopper())).toBe(false);
    expect(s.canShop()).toBe(false);
    expect(errors.report).toHaveBeenCalled();
  });

  it('ending a guest session posts logout with the guest CSRF token', async () => {
    const { s, http } = session({ authenticated: false, guest: true, csrfToken: CSRF });
    await firstValueFrom(s.loadSession());
    http.post.mockReturnValue(of(undefined));
    await firstValueFrom(s.logout());
    expect(http.post.mock.calls.at(-1)![0]).toContain('/bff/logout');
    expect(http.post.mock.calls.at(-1)![2].headers['X-CSRF-TOKEN']).toBe(CSRF);
    expect(s.guest()).toBe(false);
  });
});

describe('Guest cart without a sign-in wall', () => {
  beforeEach(() => sessionStorage.clear());
  function cart(guest: boolean) {
    const service: any = Object.create(CartService.prototype);
    const shopper = signal(guest);
    Object.assign(service, {
      items: signal([]), syncing: signal(false), loading: signal(false), pricingError: signal(null), cartId: signal(null), cartVersion: signal(0),
      skuCache: new Map(),
      session: { canShop: shopper, guest: shopper, authenticated: () => false, ensureShopper: vi.fn(() => { shopper.set(true); return of(true); }), signIn: vi.fn() }
    });
    return service;
  }
  it('starts a guest session on the first add instead of redirecting to sign-in', async () => {
    const c = cart(false);
    c.ensureCart = vi.fn(() => of(null));
    await firstValueFrom(c.addItem('11111111-1111-4111-8111-111111111111', 1));
    expect(c.session.ensureShopper).toHaveBeenCalledOnce();
    expect(c.session.signIn).not.toHaveBeenCalled();
    expect(c.ensureCart).toHaveBeenCalledOnce();
  });
  it('remembers guest lines for the tab and re-adds only missing valid lines after sign-in', () => {
    const c = cart(true);
    c.items.set([{ skuId: '11111111-1111-4111-8111-111111111111', quantity: 2 }]);
    c.rememberGuestLines();
    expect(JSON.parse(sessionStorage.getItem('nigson_guest_cart_lines')!)).toEqual([{ skuId: '11111111-1111-4111-8111-111111111111', quantity: 2 }]);
    sessionStorage.setItem('nigson_guest_cart_lines', JSON.stringify([
      { skuId: '11111111-1111-4111-8111-111111111111', quantity: 2 },
      { skuId: '22222222-2222-4222-8222-222222222222', quantity: 3 },
      { skuId: 'not-a-sku', quantity: 1 },
      { skuId: '33333333-3333-4333-8333-333333333333', quantity: -1 }]));
    c.addItem = vi.fn(() => of(null));
    c.restoreGuestLines();
    expect(c.addItem).toHaveBeenCalledOnce();
    expect(c.addItem).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222', 3);
    expect(sessionStorage.getItem('nigson_guest_cart_lines')).toBeNull();
  });
});
