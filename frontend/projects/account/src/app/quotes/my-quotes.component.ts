import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AccountService, QuoteRequestHistoryItem, QuoteService } from 'shared-ui';
import {
  LucideClipboardList,
  LucideArrowRight,
  LucidePlus,
  LucideLoader2,
  LucideAlertCircle
  ,LucideCheck
} from '@lucide/angular';

@Component({
  selector: 'app-my-quotes',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    LucideClipboardList,
    LucideArrowRight,
    LucidePlus,
    LucideLoader2,
    LucideAlertCircle
  ],
  template: `
    <div class="space-y-6">
      <div class="rounded-2xl border border-hairline bg-white p-6 md:p-8">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-widest text-brand">Wholesale</p>
            <h2 class="text-2xl font-extrabold text-ink">My Quote Requests</h2>
          </div>
          <a
            routerLink="/quote"
            class="inline-flex items-center gap-2 rounded-full bg-brand text-white px-5 py-2.5 text-sm font-semibold hover:bg-brand-deep transition-colors shadow-sm"
          >
            <svg lucidePlus class="h-4 w-4"></svg> New Quote Request
          </a>
        </div>
      </div>

      <div *ngIf="quoteSvc.loadError()" class="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <svg lucideAlertCircle class="h-5 w-5 text-red-600"></svg>
          <span>{{ quoteSvc.loadError() }}</span>
        </div>
        <button (click)="quoteSvc.loadQuotes().subscribe()" class="font-semibold text-red-600 hover:text-red-800">
          Try again
        </button>
      </div>

      <!-- Loading State -->
      <div *ngIf="quoteSvc.loading()" class="rounded-2xl border border-hairline bg-white p-16 text-center">
        <svg lucideLoader2 class="mx-auto h-8 w-8 animate-spin text-brand"></svg>
        <p class="mt-4 text-sm text-muted-ink">Loading your quote requests...</p>
      </div>

      <!-- Empty state -->
      <div *ngIf="!quoteSvc.loading() && !quoteSvc.loadError() && quotes().length === 0" class="rounded-2xl border border-hairline bg-white p-16 text-center">
        <div class="mx-auto grid h-16 w-16 place-items-center rounded-full bg-surface-alt">
          <svg lucideClipboardList class="h-8 w-8 text-muted-ink"></svg>
        </div>
        <p class="mt-4 text-lg font-bold text-ink">No quote requests yet</p>
        <p class="mt-2 text-sm text-muted-ink">Submit a wholesale quote request and track pricing or negotiations here.</p>
        <a routerLink="/quote" class="mt-6 inline-flex items-center gap-2 rounded-full bg-brand text-white px-6 py-3 text-sm font-semibold hover:bg-brand-deep transition-colors shadow-sm">
          Request a Quote <svg lucideArrowRight class="h-4 w-4"></svg>
        </a>
      </div>

      <!-- Quotes list -->
      <div *ngIf="!quoteSvc.loading() && quotes().length > 0" class="rounded-2xl border border-hairline bg-white overflow-hidden shadow-sm">
        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-hairline bg-surface-alt/50 text-[10px] font-bold uppercase tracking-widest text-muted-ink">
              <tr>
                <th class="px-6 py-4">Request</th>
                <th class="px-6 py-4">Products</th>
                <th class="px-6 py-4">Message</th>
                <th class="px-6 py-4">Status</th>
                <th class="px-6 py-4">Date</th>
                <th class="px-6 py-4">Quote</th>
                <th class="px-6 py-4">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-hairline">
              <tr *ngFor="let q of quotes()" class="hover:bg-surface-alt/30 transition-colors">
                <td class="px-6 py-4 font-bold text-ink">{{ q.subject }}</td>
                <td class="px-6 py-4 text-muted-ink max-w-xs">
                  {{ productsLabel(q) }}
                </td>
                <td class="px-6 py-4 text-muted-ink max-w-sm truncate" [title]="q.message">{{ q.message }}</td>
                <td class="px-6 py-4 whitespace-nowrap">
                  <span class="rounded-full px-3 py-1 text-[11px] font-bold" [ngClass]="quoteSvc.statusClass(q.state)">
                    {{ quoteSvc.statusLabel(q.state) }}
                  </span>
                </td>
                <td class="px-6 py-4 whitespace-nowrap text-xs text-muted-ink">{{ formatDate(q.createdAt) }}</td>
                <td class="px-6 py-4 text-xs text-muted-ink">
                  <ng-container *ngIf="offer(q) as offer; else waiting">
                    <span *ngIf="offer.state === 'OFFERED'">{{ offer.total | currency:'NGN':'symbol':'1.2-2' }}</span>
                    <span *ngIf="offer.state !== 'OFFERED'">{{ offer.state }}</span>
                  </ng-container>
                  <ng-template #waiting>{{ q.quoteId ? 'Quote linked' : 'Awaiting response' }}</ng-template>
                </td>
                <td class="px-6 py-4">
                  <button *ngIf="offer(q)?.state === 'OFFERED'" (click)="openAccept(q)" class="inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white"><svg lucideCheck class="h-3.5 w-3.5"></svg> Accept</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div *ngIf="accepting()" class="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-4">
        <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
          <div class="flex items-center justify-between"><h3 class="text-lg font-extrabold">{{ reviewing() ? 'Review checkout' : 'Accept quote' }}</h3><button (click)="accepting.set(null); reviewing.set(false)" class="text-muted-ink">×</button></div>
          <p *ngIf="!reviewing()" class="mt-2 text-sm text-muted-ink">Review the quoted items and delivery address before accepting.</p>
          <label class="mt-5 block text-xs font-bold uppercase tracking-widest text-muted-ink">Delivery address</label>
          <select [(ngModel)]="selectedAddressId" class="mt-2 w-full rounded-xl border border-hairline px-3 py-3 text-sm">
            <option value="">Select an address</option>
            <option *ngFor="let address of accountSvc.addresses()" [value]="address.id">{{ address.label || address.line1 }} — {{ address.city }}</option>
          </select>
          <div *ngIf="reviewing()" class="mt-5 rounded-xl border border-hairline bg-surface-alt/40 p-4 text-sm">
            <div class="flex justify-between gap-4"><span class="text-muted-ink">Product</span><strong>{{ currentOffer()?.productName || currentOffer()?.subject || 'Quoted product' }}</strong></div>
            <div class="mt-2 flex justify-between gap-4"><span class="text-muted-ink">Quantity</span><strong>{{ currentOffer()?.quantity || currentOffer()?.products?.[0]?.quantity || 1 }}</strong></div>
            <div class="mt-2 flex justify-between gap-4"><span class="text-muted-ink">Quoted total</span><strong>{{ currentOffer()?.total | currency:'NGN':'symbol':'1.2-2' }}</strong></div>
            <p class="mt-3 text-xs text-muted-ink">Shipping and tax, if applicable, will be shown before payment.</p>
          </div>
          <p *ngIf="acceptError()" class="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{{ acceptError() }}</p>
          <button *ngIf="!reviewing()" (click)="reviewCheckout()" [disabled]="!selectedAddressId" class="mt-5 w-full rounded-full bg-brand py-3 text-sm font-bold text-white disabled:opacity-50">Review checkout</button>
          <button *ngIf="reviewing()" (click)="confirmAccept()" [disabled]="!selectedAddressId || acceptingBusy()" class="mt-5 w-full rounded-full bg-brand py-3 text-sm font-bold text-white disabled:opacity-50">{{ acceptingBusy() ? 'Preparing payment…' : 'Confirm and continue to payment' }}</button>
        </div>
      </div>
    </div>
  `
})
export class MyQuotesComponent implements OnInit {
  quoteSvc = inject(QuoteService);
  accountSvc = inject(AccountService);
  private router = inject(Router);
  offerDetails = signal<Record<string, any>>({});
  accepting = signal<any>(null);
  reviewing = signal(false);
  acceptingBusy = signal(false);
  acceptError = signal<string | null>(null);
  selectedAddressId = '';

  get quotes() {
    return this.quoteSvc.quotes;
  }

  ngOnInit(): void {
    this.accountSvc.loadAddresses().subscribe();
    this.quoteSvc.loadQuotes().subscribe(page => {
      for (const quote of page?.items ?? []) {
        if (!quote.quoteId) continue;
        this.quoteSvc.loadQuote(quote.quoteId).subscribe({ next: detail => this.offerDetails.update(all => ({ ...all, [quote.leadId]: detail })) });
      }
    });
  }

  offer(q: QuoteRequestHistoryItem): any { return this.offerDetails()[q.leadId] ?? null; }

  openAccept(q: QuoteRequestHistoryItem): void {
    this.acceptError.set(null);
    this.selectedAddressId = this.accountSvc.addresses().find(a => a.isDefault)?.id || this.accountSvc.addresses()[0]?.id || '';
    this.reviewing.set(false);
    this.accepting.set({ request: q, quote: this.offer(q) });
  }

  currentOffer(): any { return this.accepting()?.quote ?? null; }

  reviewCheckout(): void {
    if (!this.selectedAddressId || !this.accepting()) return;
    this.acceptError.set(null);
    this.reviewing.set(true);
  }

  confirmAccept(): void {
    const current = this.accepting();
    if (!current || !this.selectedAddressId) return;
    const quote = current.quote;
    this.acceptingBusy.set(true); this.acceptError.set(null);
    this.quoteSvc.getQuoteDelivery(quote.id, { revisionId: quote.revisionId, addressId: this.selectedAddressId, deliveryMode: 'IMMEDIATE', scheduledFor: null }, quote.version).subscribe({
      next: delivery => this.quoteSvc.acceptQuote(quote.id, { revisionId: quote.revisionId, addressId: this.selectedAddressId, carrierQuoteId: delivery.id }, quote.version).subscribe({
        next: result => {
          this.acceptingBusy.set(false);
          this.accepting.set(null);
          this.reviewing.set(false);
          this.quoteSvc.loadQuotes().subscribe();
          const orderId = result?.order?.id || result?.orderId;
          const checkoutUrl = result?.payment?.checkoutUrl;
          const paymentReference = result?.payment?.reference;
          if (orderId) sessionStorage.setItem('nigson.checkout.last', orderId);
          if (orderId && paymentReference) sessionStorage.setItem('nigson.checkout.payment.' + paymentReference, orderId);
          if (checkoutUrl) {
            window.location.assign(checkoutUrl);
            return;
          }
          if (orderId) {
            void this.router.navigate(['/account/orders', orderId]);
            return;
          }
          this.acceptError.set('The quote was accepted, but the created order could not be opened. Refresh My Orders to continue.');
        },
        error: error => { this.acceptingBusy.set(false); this.acceptError.set(error?.error?.detail || 'Unable to accept this quote.'); }
      }),
      error: error => { this.acceptingBusy.set(false); this.acceptError.set(error?.error?.detail || 'Unable to calculate delivery for this quote.'); }
    });
  }

  productsLabel(quote: QuoteRequestHistoryItem): string {
    return quote.products.map(product => `${product.skuId} × ${product.quantity}`).join(', ');
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '-';
    try {
      return new Date(dateStr).toLocaleDateString('en-NG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return dateStr;
    }
  }
}
