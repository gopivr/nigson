import '@angular/compiler';
import { Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, of } from 'rxjs';
import { describe, it, expect, vi } from 'vitest';
import { SessionService } from './session.service';
import { ApiErrorsService } from './api-errors.service';

function session(memberships: any[]) {
  const http = { get: vi.fn(() => of({ authenticated: true, partyId: 'p1', displayName: 'Ada', roles: ['CUSTOMER'], organizationMemberships: memberships, csrfToken: 'x'.repeat(43) })) };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, { provide: ApiErrorsService, useValue: { report: () => {}, clear: () => {} } }, { provide: SessionService, useFactory: () => new SessionService() }] });
  return injector.get(SessionService);
}

describe('Partner session', () => {
  it('recognises an approved distributor and routes them to the business account', async () => {
    const s = session([{ organizationId: 'o1', role: 'OWNER', partnerType: 'DISTRIBUTOR' }]);
    await firstValueFrom(s.loadSession());
    expect(s.isBusinessPartner()).toBe(true);
    expect(s.partnerOrganizationId()).toBe('o1');
    expect(s.partnerHome()).toEqual({ label: 'Business account', path: '/account/business' });
    expect(s.priceHeading('Starting from')).toBe('Your distributor price');
    expect(s.unpricedText()).toBe('Price on request');
  });

  it('labels wholesale pricing and sends affiliates to their dashboard', async () => {
    const wholesaler = session([{ organizationId: 'o2', role: 'OWNER', partnerType: 'WHOLESALE' }]);
    await firstValueFrom(wholesaler.loadSession());
    expect(wholesaler.priceHeading('Starting from')).toBe('Your wholesale price');
    const affiliate = session([{ organizationId: 'o3', role: 'OWNER', partnerType: 'AFFILIATE' }]);
    await firstValueFrom(affiliate.loadSession());
    expect(affiliate.isAffiliate()).toBe(true);
    expect(affiliate.isBusinessPartner()).toBe(false);
    expect(affiliate.partnerHome()).toEqual({ label: 'Affiliate dashboard', path: '/account/affiliate' });
    expect(affiliate.priceHeading('Starting from')).toBe('Starting from');
  });

  it('treats suspended or plain members as ordinary customers', async () => {
    const s = session([{ organizationId: 'o4', role: 'BUYER', partnerType: null }]);
    await firstValueFrom(s.loadSession());
    expect(s.partnerType()).toBeNull();
    expect(s.partnerHome()).toBeNull();
    expect(s.unpricedText()).toBe('Contact for price');
  });
});
