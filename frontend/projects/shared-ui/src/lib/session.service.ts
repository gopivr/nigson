import {safeReturnPath, loginDestination} from './staff-access';
import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { catchError, finalize, map, shareReplay, switchMap, tap } from 'rxjs/operators';
import { ApiErrorsService, isAnonymousSessionUnauthorized, shopperFailure } from './api-errors.service';
import { BFF_BASE } from './api.service';

export const PASSWORD_CHANGE_RETURN_PATH = '/account/settings';

/**
 * Build a BFF login URL. `action` is a closed action name: the BFF maps
 * `password` to Keycloak's UPDATE_PASSWORD required action and rejects anything else.
 * The local Compose callback defaults to localhost:4200. Host-only session cookies
 * created on 127.0.0.1 are not sent to that callback host.
 */
function identityLoginUrl(target: string, action?: 'password' | 'register'): string {
  const loginUrl = new URL(`${BFF_BASE}/bff/login`, window.location.origin);
  if (!BFF_BASE && window.location.protocol === 'http:' &&
    window.location.hostname === '127.0.0.1' && window.location.port === '4200') {
    loginUrl.hostname = 'localhost';
  }
  loginUrl.searchParams.set('returnTo', target);
  if (action) loginUrl.searchParams.set('action', action);
  return loginUrl.toString();
}

/** Where sign-up goes when the app's own registration API is not enabled; identity renders the form. */
export function registerUrl(returnTo: string = '/account'): string {
  return identityLoginUrl(safeReturnPath(returnTo) ?? '/account', 'register');
}

/**
 * The app's own sign-up form posts to /bff/register, which exists only in local and test
 * (ADR-023). Everywhere else "Create account" opens identity's themed registration page.
 */
export function inAppRegistration(): boolean {
  return typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
}

/** The "Create account" destination: the local in-app form, or identity's registration page. */
export function signupUrl(returnTo: string = '/account'): string {
  return inAppRegistration() ? '/auth/signup' : registerUrl(returnTo);
}

/** Where the Change password action sends the browser; identity renders the form. */
export function changePasswordUrl(returnTo: string = PASSWORD_CHANGE_RETURN_PATH): string {
  return identityLoginUrl(safeReturnPath(returnTo) ?? PASSWORD_CHANGE_RETURN_PATH, 'password');
}

export type PartnerType = 'DISTRIBUTOR' | 'WHOLESALE' | 'AFFILIATE';
export const PARTNER_LABELS: Record<PartnerType, string> = { DISTRIBUTOR: 'Distributor', WHOLESALE: 'Wholesaler', AFFILIATE: 'Affiliate Marketer' };

/** The server-side Commerce BFF session view. The browser never stores identity tokens. */
export interface BffSession {
  authenticated: boolean;
  partyId?: string | null;
  displayName?: string | null;
  roles?: string[];
  organizationMemberships?: Array<{ organizationId: string; role: string; partnerType?: PartnerType | null }>;
  expiresAt?: string | null;
  csrfToken?: string | null;
  /** Guest-checkout session (ADR-037): not signed in, but may use the cart and check out. */
  guest?: boolean;
}

@Injectable({ providedIn: 'root' })
export class SessionService {
  private http = inject(HttpClient);
  private errors = inject(ApiErrorsService);
  readonly csrfToken = signal<string | null>(null);
  readonly authenticated = signal(false);
  /** A guest-checkout session: cart, checkout and own-order pages only. */
  readonly guest = signal(false);
  /** Signed in or a guest: the cart and checkout are available. */
  readonly canShop = computed(() => this.authenticated() || this.guest());
  readonly userId = signal<string | null>(null);
  readonly fullName = signal<string | null>(null);
  readonly email = signal<string | null>(null);
  readonly roles = signal<string[]>([]);
  readonly sessionLoaded = signal(false);
  /** Approved partner type with an ACTIVE entitlement (one per customer), or null. */
  readonly partnerType = signal<PartnerType | null>(null);
  readonly partnerOrganizationId = signal<string | null>(null);

  constructor() { this.loadSession().subscribe({error: () => {}}); }

  /** Load only the session asserted by the Java BFF cookie. */
  loadSession(): Observable<BffSession> {
    // Callers arriving while a read is in flight share it instead of issuing a second request.
    if (this.sessionRead) return this.sessionRead;
    const read = this.http.get<BffSession>(`${BFF_BASE}/bff/session`, {withCredentials:true}).pipe(
      tap(session=>this.applySession(session)),
      catchError(error=>{
        this.clearSessionState();
        if (isAnonymousSessionUnauthorized(error, 'GET', `${BFF_BASE}/bff/session`)) {
          return of({ authenticated: false });
        }
        this.errors.report(this.errors.describe(error,'GET','/bff/session'),undefined,shopperFailure(error));
        return throwError(()=>error);
      }),
      finalize(()=>{ if (this.sessionRead === read) this.sessionRead = null; }),
      shareReplay({bufferSize:1, refCount:false})
    );
    this.sessionRead = read;
    return read;
  }
  private sessionRead: Observable<BffSession> | null = null;

  /**
   * Ensure the visitor can use the cart: an existing account or guest session is
   * reused; otherwise the BFF starts a guest-checkout session (no sign-in needed).
   */
  ensureShopper(): Observable<boolean> {
    if (this.canShop()) return of(true);
    const ready$ = this.sessionLoaded() ? of(null) : this.loadSession().pipe(catchError(() => of(null)));
    return ready$.pipe(switchMap(() => this.canShop() ? of(true) : this.startGuest()));
  }

  private guestStart: Observable<boolean> | null = null;
  /** API-250: start a guest-checkout session. Concurrent callers share one request. */
  startGuest(): Observable<boolean> {
    if (this.guestStart) return this.guestStart;
    const start = this.http.post<BffSession>(`${BFF_BASE}/bff/guest`, {}, { withCredentials: true }).pipe(
      tap(session => this.applySession(session)),
      map(() => this.canShop()),
      catchError(error => {
        this.errors.report(this.errors.describe(error, 'POST', '/bff/guest'), undefined, shopperFailure(error, 'POST'));
        return of(false);
      }),
      finalize(() => { if (this.guestStart === start) this.guestStart = null; }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    this.guestStart = start;
    return start;
  }


  /** Start the Keycloak authorization-code flow through the Java BFF. */
  consumeLoginReturn():string|null {
    try {
      const pending=sessionStorage.getItem('nigson_login_return');
      if(pending===null)return null;
      sessionStorage.removeItem('nigson_login_return');
      return loginDestination(this.roles(),pending==='DEFAULT'?undefined:pending);
    } catch { return null; }
  }

  signIn(returnUrl?: string, forceLogin = false): void {
    const requested=safeReturnPath(returnUrl);
    try { sessionStorage.setItem('nigson_login_return',requested??'DEFAULT'); } catch { }
    returnUrl=requested??'/account';
    const target = ['/', '/account', '/shop', '/checkout', '/admin', '/distributor'].includes(returnUrl)
      ? returnUrl
      : returnUrl.startsWith('/distributor')
        ? '/distributor'
        : returnUrl.startsWith('/checkout') || returnUrl.startsWith('/cart')
          ? '/checkout'
          : returnUrl.startsWith('/admin')
            ? '/admin'
            : '/account';
    const url = new URL(identityLoginUrl(target));
    if (forceLogin) url.searchParams.set('reauth', '1');
    window.location.assign(url.toString());
  }

  /**
   * Delegate credential change to Keycloak. Commerce never sees or stores passwords;
   * identity renders the form after the BFF starts the closed UPDATE_PASSWORD action.
   */
  changePassword(returnUrl: string = PASSWORD_CHANGE_RETURN_PATH): void {
    window.location.assign(changePasswordUrl(returnUrl));
  }

  clearSession(): void {
    this.logout().subscribe();
  }

  /** Use the current CSRF proof (loading it if needed), end one server session, then clear local state. */
  logout(): Observable<void> {
    const session$=this.csrfToken()?of({authenticated:this.authenticated(),guest:this.guest(),csrfToken:this.csrfToken()} as BffSession):this.loadSession();
    return session$.pipe(switchMap(session=>session.authenticated || session.guest ? this.http.post<void>(`${BFF_BASE}/bff/logout`,{}, {withCredentials:true,headers:{'X-CSRF-TOKEN':session.csrfToken ?? ''}}) : of(undefined)),tap(()=>this.clearSessionState()));
  }

  clearSessionState(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('nigson_local_admin_session');
      }
    } catch { }
    this.authenticated.set(false);
    this.guest.set(false);
    this.userId.set(null);
    this.fullName.set(null);
    this.email.set(null);
    this.roles.set([]);
    this.partnerType.set(null);
    this.partnerOrganizationId.set(null);
    this.csrfToken.set(null);
    this.sessionLoaded.set(true);
  }

  private applySession(session: BffSession): void {
    const guest = session.authenticated !== true && session.guest === true;
    this.authenticated.set(session.authenticated === true);
    this.guest.set(guest);
    this.userId.set(session.authenticated ? session.partyId ?? null : null);
    this.fullName.set(session.authenticated || guest ? session.displayName ?? null : null);
    this.email.set(null);
    this.roles.set(session.authenticated ? [...(session.roles ?? [])] : []);
    this.csrfToken.set(session.authenticated || guest ? session.csrfToken ?? null : null);
    const partner = session.authenticated ? (session.organizationMemberships ?? []).find(m => m.partnerType === 'DISTRIBUTOR' || m.partnerType === 'WHOLESALE' || m.partnerType === 'AFFILIATE') : undefined;
    this.partnerType.set(partner?.partnerType ?? null);
    this.partnerOrganizationId.set(partner?.organizationId ?? null);
    this.sessionLoaded.set(true);
  }

  /** Distributor or wholesaler: business pricing and the business account page. */
  isBusinessPartner(): boolean { const type = this.partnerType(); return type === 'DISTRIBUTOR' || type === 'WHOLESALE'; }
  isAffiliate(): boolean { return this.partnerType() === 'AFFILIATE'; }
  partnerLabel(): string | null { const type = this.partnerType(); return type ? PARTNER_LABELS[type] : null; }
  /** Heading above a product price: business partners see whose price it is. */
  priceHeading(fallback: string): string {
    const type = this.partnerType();
    return type === 'DISTRIBUTOR' ? 'Your distributor price' : type === 'WHOLESALE' ? 'Your wholesale price' : fallback;
  }
  /** Text shown when no price is available for this customer. */
  unpricedText(fallback = 'Contact for price'): string { return this.isBusinessPartner() ? 'Price on request' : fallback; }
  /** Where an approved partner manages their partnership; null for everyone else. */
  partnerHome(): { label: string; path: string } | null {
    if (this.isBusinessPartner()) return { label: 'Business account', path: '/account/business' };
    if (this.isAffiliate()) return { label: 'Affiliate dashboard', path: '/account/affiliate' };
    return null;
  }

  hasRole(role: string): boolean {
    const r = role.toUpperCase();
    return this.roles().some(x => x.toUpperCase() === r);
  }

  isAdmin(): boolean { return this.hasRole('ADMIN'); }
  isCustomer(): boolean { return this.hasRole('CUSTOMER'); }
  isStaff(): boolean { return ['ADMIN', 'SALES', 'OPERATIONS', 'FINANCE', 'CONTENT_EDITOR', 'CONTENT_PUBLISHER', 'ANALYST'].some(role => this.hasRole(role)); }
  isSales(): boolean { return this.hasRole('SALES'); }
  isOperations(): boolean { return this.hasRole('OPERATIONS'); }
  isContentEditor(): boolean { return this.hasRole('CONTENT_EDITOR'); }
  isContentPublisher(): boolean { return this.hasRole('CONTENT_PUBLISHER'); }
}
