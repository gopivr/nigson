import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AdminService, AdminHeadingComponent, BadgeComponent, statusTone, StatCardComponent } from 'shared-ui';
import { LucideSearch, LucideEye, LucideX } from '@lucide/angular';

@Component({
  selector: 'app-admin-quotes',
  standalone: true,
  imports: [CommonModule, FormsModule, AdminHeadingComponent, BadgeComponent, StatCardComponent, LucideSearch, LucideEye, LucideX],
  template: `
    <lib-admin-heading title="Quote Requests" subtitle="Wholesale pricing requests from customers and retailers"></lib-admin-heading>

    <div *ngIf="admin.quoteLoadError()" class="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-center justify-between">
      <span>{{ admin.quoteLoadError() }}</span>
      <button (click)="admin.loadStaffQuotes().subscribe()" class="font-semibold text-red-600 hover:text-red-800">Try again</button>
    </div>
    
    <div class="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <lib-stat-card label="Total requests" [value]="admin.quotes().length.toString()"></lib-stat-card>
      <lib-stat-card label="Pending" [value]="getStat('Pending').toString()"></lib-stat-card>
      <lib-stat-card label="Quoted" [value]="getStat('Quoted').toString()"></lib-stat-card>
      <lib-stat-card label="Closed" [value]="getStat('Closed').toString()"></lib-stat-card>
    </div>

    <div class="mb-5 flex flex-wrap gap-3">
      <div class="relative w-[320px]">
        <svg lucideSearch class="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"></svg>
        <input type="text" [(ngModel)]="searchQuery" placeholder="Search quote requests..." class="w-full rounded-full border border-gray-200 bg-white py-2 pl-10 pr-4 text-sm text-ink shadow-sm outline-none transition-all focus:border-gray-300 focus:ring-4 focus:ring-gray-100">
      </div>
      <select [(ngModel)]="statusFilter" class="rounded-full border border-gray-200 bg-white px-5 py-2 text-sm text-ink shadow-sm outline-none focus:border-gray-300 focus:ring-4 focus:ring-gray-100">
        <option *ngFor="let s of statuses" [value]="s">{{ s }}</option>
      </select>
    </div>

    <div class="rounded-[20px] border border-gray-100 bg-white shadow-sm overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full min-w-[720px] text-left text-sm text-ink">
          <thead class="border-b border-gray-100 bg-white text-[10px] font-bold uppercase tracking-widest text-muted-ink">
            <tr>
              <th class="px-6 py-5">Request</th>
              <th class="px-6 py-5">Customer</th>
              <th class="px-6 py-5">Product</th>
              <th class="px-6 py-5">Qty</th>
              <th class="px-6 py-5">Date</th>
              <th class="px-6 py-5">Status</th>
              <th class="px-6 py-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100">
            <tr *ngFor="let q of pagedQuotes()" class="transition-colors hover:bg-gray-50/50">
              <td class="px-6 py-4 whitespace-nowrap font-semibold">{{ q.number }}</td>
              <td class="px-6 py-4">{{ q.customer }}<br><span class="text-xs text-muted-ink">{{ q.email }}</span></td>
              <td class="px-6 py-4">{{ q.product }}<br><span class="text-xs text-muted-ink">{{ q.sku }}</span></td>
              <td class="px-6 py-4 font-semibold">{{ q.quantity || '—' }}</td>
              <td class="px-6 py-4 whitespace-nowrap text-muted-ink">{{ q.date | date:'mediumDate' }}</td>
              <td class="px-6 py-4"><lib-badge [tone]="getTone(q.status)">{{ q.status }}</lib-badge></td>
              <td class="px-6 py-4 text-right">
                <div class="flex justify-end">
                  <button (click)="viewDetail(q)" class="grid h-8 w-8 place-items-center rounded-full border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-900 transition-all shadow-sm" title="View"><svg lucideEye class="h-3.5 w-3.5"></svg></button>
                </div>
              </td>
            </tr>
            <tr *ngIf="filteredList().length === 0">
              <td colspan="7" class="p-12 text-center text-muted-ink">No quote requests match your filters.</td>
            </tr>
          </tbody>
        </table>
        <div *ngIf="filteredList().length > pageSize" class="flex items-center justify-between border-t border-hairline px-6 py-3 text-sm">
          <span class="text-muted-ink">Page {{ quotePage() }} of {{ quotePageCount() }}</span>
          <div class="flex gap-2"><button type="button" (click)="setQuotePage(quotePage() - 1)" [disabled]="quotePage() <= 1" class="rounded-full border border-hairline px-3 py-1.5 disabled:opacity-40">Previous</button><button type="button" (click)="setQuotePage(quotePage() + 1)" [disabled]="quotePage() >= quotePageCount()" class="rounded-full border border-hairline px-3 py-1.5 disabled:opacity-40">Next</button></div>
        </div>
      </div>
    </div>

    <!-- Modal Overlay -->
    <div *ngIf="view()" class="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-sm p-4">
      <div class="w-full max-w-2xl rounded-[24px] border border-gray-100 bg-white p-8 shadow-2xl animate-in fade-in zoom-in-95 duration-200">
        <div class="mb-6 flex items-center justify-between">
          <h2 class="text-lg font-extrabold text-ink">Quote {{ view().number }}</h2>
          <button (click)="view.set(null)" class="grid h-8 w-8 place-items-center rounded-full bg-gray-50 text-gray-500 hover:bg-gray-100 transition-colors"><svg lucideX class="h-4 w-4"></svg></button>
        </div>
        
        <div class="space-y-4 text-sm">
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Customer</p>
              <p class="mt-1 font-semibold text-ink">{{ view().customer }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Email</p>
              <p class="mt-1 font-semibold text-ink">{{ view().email }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Phone</p>
              <p class="mt-1 font-semibold text-ink">{{ view().phone || '—' }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Product</p>
              <p class="mt-1 font-semibold text-ink">{{ view().product }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">SKU</p>
              <p class="mt-1 font-semibold text-ink">{{ view().sku || '—' }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Quantity</p>
              <p class="mt-1 font-semibold text-ink">{{ view().quantity || '—' }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Submitted</p>
              <p class="mt-1 font-semibold text-ink">{{ view().date | date:'mediumDate' }}</p>
            </div>
            <div class="rounded-xl border border-gray-100 px-4 py-3">
              <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Status</p>
              <p class="mt-1 font-semibold text-ink">{{ view().status }}</p>
            </div>
          </div>
          
          <div class="rounded-xl border border-gray-100 px-4 py-3">
            <p class="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-ink">Customer message</p>
            <p class="mt-1 text-sm text-ink">{{ view().message }}</p>
          </div>
          
          <div>
            <label class="mb-2 block text-xs font-bold uppercase tracking-widest text-muted-ink">Quote response</label>
            <div class="grid gap-3 sm:grid-cols-2">
              <input type="number" min="0" step="0.01" [(ngModel)]="offerPrice" placeholder="Unit price (NGN)" class="rounded-xl border border-gray-200 px-4 py-3 text-sm" />
              <input type="date" [(ngModel)]="offerValidUntil" class="rounded-xl border border-gray-200 px-4 py-3 text-sm" />
            </div>
            <textarea rows="3" [(ngModel)]="reply" placeholder="Delivery time or terms for the customer..." class="mt-3 w-full rounded-[20px] border border-gray-200 bg-white px-5 py-4 text-sm text-ink shadow-sm focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/20"></textarea>
          </div>
          
          <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div class="flex gap-3 ml-auto">
              <button (click)="setStatus(view().id, 'Closed'); view.set(null)" class="rounded-full border border-gray-200 px-5 py-2.5 text-sm font-bold">Close</button>
              <button (click)="sendQuote(view())" [disabled]="!view().quantity || !offerPrice || !offerValidUntil || sending" class="rounded-full bg-brand px-6 py-2.5 text-sm font-bold text-white hover:bg-brand-600 shadow-sm transition-colors disabled:opacity-50">{{ sending ? 'Sending…' : 'Send offer' }}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `
})
export class AdminQuotesComponent implements OnInit {
  readonly pageSize = 10;
  readonly quotePageIndex = signal(1);
  ngOnInit() {
    this.admin.loadStaffQuotes().subscribe();
  }
  admin = inject(AdminService);
  
  searchQuery = signal('');
  statusFilter = signal('All statuses');
  view = signal<any>(null);
  reply = '';
  offerPrice = '';
  offerValidUntil = '';
  sending = false;

  rawStatuses = ["Pending", "Under Review", "Quoted", "Closed"];
  statuses = ["All statuses", ...this.rawStatuses];

  getTone(status: string) { return statusTone(status); }

  getStat(status: string) {
    return this.admin.quotes().filter(q => q.status === status).length;
  }

  filteredList = computed(() => {
    let list = this.admin.quotes();
    const q = this.searchQuery().toLowerCase();
    const s = this.statusFilter();

    if (q) {
      list = list.filter(x => 
        (x.customer + x.email + x.product + (x.sku || '') + x.number).toLowerCase().includes(q)
      );
    }
    if (s !== 'All statuses') {
      list = list.filter(x => x.status === s);
    }
    return list;
  });
  quotePageCount = computed(() => Math.max(1, Math.ceil(this.filteredList().length / this.pageSize)));
  quotePage = computed(() => Math.min(this.quotePageIndex(), this.quotePageCount()));
  pagedQuotes = computed(() => { const page = this.quotePage(); const start = (page - 1) * this.pageSize; return this.filteredList().slice(start, start + this.pageSize); });
  setQuotePage(page: number): void { this.quotePageIndex.set(Math.max(1, Math.min(page, this.quotePageCount()))); }

  viewDetail(quote: any) {
    this.view.set({ ...quote });
    this.reply = '';
    this.offerPrice = '';
    const expiry = new Date(); expiry.setDate(expiry.getDate() + 7);
    this.offerValidUntil = expiry.toISOString().slice(0, 10);
  }

  setStatus(id: string, s: any) {
    this.admin.setQuoteStatus(id, s);
    if (this.view() && this.view().id === id) {
      this.view.update((v: any) => ({ ...v, status: s }));
    }
  }

  sendQuote(row: any) {
    if (!row || !this.offerPrice || !this.offerValidUntil) return;
    this.sending = true;
    this.admin.sendQuoteOffer(row, String(this.offerPrice), `${this.offerValidUntil}T23:59:59Z`, this.reply, String(row.quantity)).subscribe({
      next: () => { this.sending = false; this.view.set(null); },
      error: () => { this.sending = false; }
    });
  }
}
