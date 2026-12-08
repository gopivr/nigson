import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpContext } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { SessionService, LOCAL_API_FAILURE_CODES } from 'shared-ui';

interface MyOrganization { id: string; name: string; membershipRole: string; entitlementState: string; }

/** Approved distributors and wholesalers: what their business access gives them and where to use it. */
@Component({
  selector: 'app-business-account',
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
  <section class="w-full min-w-0 space-y-6">
    <header>
      <h1 class="text-2xl font-bold text-ink">Business account</h1>
      <p class="mt-1 text-sm text-muted-ink">Your approved partner access with Nigson.</p>
    </header>

    <div *ngIf="!session.isBusinessPartner()" class="rounded-2xl border border-hairline bg-white p-4 text-sm sm:p-6">
      <p>Business access is for approved distributors and wholesalers.</p>
      <a routerLink="/distributor" class="mt-3 inline-block font-semibold text-brand">Apply or check your application</a>
    </div>

    <ng-container *ngIf="session.isBusinessPartner()">
      <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6">
        <div class="flex flex-wrap items-center gap-3">
          <span class="rounded-full bg-brand/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-brand">{{ session.partnerLabel() }}</span>
          <span class="rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800">Active</span>
        </div>
        <p *ngIf="organization()?.name as name" class="mt-3 break-words text-lg font-semibold text-ink">{{ name }}</p>
        <p *ngIf="loading()" role="status" class="mt-2 text-sm text-muted-ink">Loading business details…</p>
        <p *ngIf="error()" role="alert" class="mt-2 break-words text-sm text-red-700">{{ error() }}</p>
      </div>

      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div class="min-w-0 rounded-2xl border border-hairline bg-white p-4 sm:p-6">
          <h2 class="font-bold text-ink">Your {{ priceName() }}</h2>
          <p class="mt-2 text-sm text-muted-ink">While you are signed in, the shop shows your {{ priceName() }} automatically, labelled on each product. Minimum order quantities for business buying are shown with the price.</p>
          <p class="mt-2 text-sm text-muted-ink">Products without a {{ priceName() }} show <em>Price on request</em> — ask us for a quote.</p>
          <a routerLink="/products" class="mt-4 inline-block rounded-xl bg-brand px-4 py-2 text-sm font-bold text-white">Shop with {{ priceName() }}</a>
        </div>
        <div class="min-w-0 rounded-2xl border border-hairline bg-white p-4 sm:p-6">
          <h2 class="font-bold text-ink">Bulk orders and quotes</h2>
          <p class="mt-2 text-sm text-muted-ink">For large or recurring orders, request a quote. Accepted quotes check out like a normal order.</p>
          <div class="mt-4 flex flex-wrap gap-3">
            <a routerLink="/quote" class="rounded-xl border border-hairline px-4 py-2 text-sm font-semibold">Request a quote</a>
            <a routerLink="/account/quotes" class="rounded-xl border border-hairline px-4 py-2 text-sm font-semibold">My quotes</a>
            <a routerLink="/account/orders" class="rounded-xl border border-hairline px-4 py-2 text-sm font-semibold">My orders</a>
          </div>
        </div>
      </div>

      <p class="text-xs text-muted-ink">Questions about your business terms? <a routerLink="/contact" class="font-semibold text-brand">Contact us</a>.</p>
    </ng-container>
  </section>`
})
export class BusinessAccountComponent implements OnInit {
  readonly session = inject(SessionService);
  private http = inject(HttpClient);
  readonly organizations = signal<MyOrganization[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly organization = computed(() => this.organizations().find(o => o.id === this.session.partnerOrganizationId()) ?? null);
  readonly priceName = computed(() => this.session.partnerType() === 'WHOLESALE' ? 'wholesale prices' : 'distributor prices');

  ngOnInit(): void {
    if (!this.session.isBusinessPartner()) return;
    this.loading.set(true);
    this.http.get<MyOrganization[]>('/api/v1/me/organizations', { context: new HttpContext().set(LOCAL_API_FAILURE_CODES, ['FEATURE_DISABLED', 'ACCESS_DENIED']) }).subscribe({
      next: rows => { this.organizations.set(Array.isArray(rows) ? rows : []); this.loading.set(false); },
      error: () => { this.error.set('Business details could not be loaded. Your business pricing still applies.'); this.loading.set(false); }
    });
  }
}
