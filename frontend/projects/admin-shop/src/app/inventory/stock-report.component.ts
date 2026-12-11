import { Component, inject, computed, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AdminService, AdminHeadingComponent, BadgeComponent, DEFAULT_LOW_STOCK_THRESHOLD, LowStockService, LowStockThreshold } from 'shared-ui';

@Component({
  selector: 'app-stock-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, AdminHeadingComponent, BadgeComponent],
  template: `
    <lib-admin-heading [title]="isOutOfStock() ? 'Out of Stock' : 'Low Stock'" [subtitle]="isOutOfStock() ? 'Products that require immediate restocking.' : 'Products with ' + threshold() + ' or fewer available units.'"></lib-admin-heading>

    <section *ngIf="!isOutOfStock()" class="mb-4 rounded-2xl border border-hairline bg-white p-4 text-sm">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-muted-ink">Low-stock level: <strong class="text-ink">{{ threshold() }} units</strong>
          <span *ngIf="setting() && !setting()!.configured"> (default)</span>.
          Also used for the “Low stock” label customers see on product pages.</p>
        <button *ngIf="canEdit() && !editing()" type="button" (click)="startEdit()" class="rounded-lg border border-hairline px-3 py-1.5 text-xs font-bold text-ink hover:bg-surface-alt">Change</button>
      </div>
      <form *ngIf="editing()" (ngSubmit)="save()" class="mt-3 grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <label class="text-xs font-semibold text-ink">Units
          <input type="number" min="0" step="1" required [(ngModel)]="draftThreshold" name="threshold" class="mt-1 w-full rounded-lg border p-2 text-sm">
        </label>
        <label class="text-xs font-semibold text-ink">Reason (kept in the audit log)
          <input type="text" required minlength="10" maxlength="500" [(ngModel)]="draftReason" name="reason" placeholder="e.g. Reorder lead time is now three weeks" class="mt-1 w-full rounded-lg border p-2 text-sm">
        </label>
        <div class="flex gap-2">
          <button type="submit" [disabled]="saving()" class="rounded-lg bg-brand px-3 py-2 text-xs font-bold text-white disabled:opacity-60">{{ saving() ? 'Saving…' : 'Save' }}</button>
          <button type="button" (click)="editing.set(false)" class="rounded-lg border border-hairline px-3 py-2 text-xs font-bold">Cancel</button>
        </div>
      </form>
      <p *ngIf="error()" class="mt-2 text-xs font-semibold text-rose-600" role="alert">{{ error() }}</p>
      <p *ngIf="saved()" class="mt-2 text-xs font-semibold text-emerald-700" role="status">Saved. Product pages pick up the new level within a minute.</p>
    </section>

    <div class="rounded-2xl border border-hairline bg-white shadow-sm overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full min-w-[720px] text-left text-sm text-ink">
          <thead class="border-b border-hairline bg-surface-alt/50 text-[10px] font-bold uppercase tracking-widest text-muted-ink">
            <tr>
              <th class="px-6 py-4">Product</th>
              <th class="px-6 py-4">Category</th>
              <th class="px-6 py-4">Price</th>
              <th class="px-6 py-4">Available to sell</th>
              <th class="px-6 py-4">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-hairline">
            <tr *ngFor="let p of filteredProducts()" class="transition-colors hover:bg-surface-alt/30">
              <td class="px-6 py-4">
                <p class="font-bold"><a [routerLink]="admin.can('products') ? ['/admin/inventory/products', p.sku, 'edit'] : null" class="hover:text-brand hover:underline">{{ p.name }}</a></p>
                <p class="text-xs text-muted-ink">{{ p.sku }}</p>
              </td>
              <td class="px-6 py-4 text-muted-ink">{{ p.category }}</td>
              <td class="px-6 py-4 font-semibold">{{ p.price | currency:'NGN':'symbol-narrow':'1.0-0' }}</td>
              <td class="px-6 py-4 font-bold" [ngClass]="(p.available ?? 0) <= 0 ? 'text-rose-600' : 'text-amber-600'">{{ (p.available ?? 0) | number }}</td>
              <td class="px-6 py-4"><lib-badge [tone]="(p.available ?? 0) <= 0 ? 'danger' : 'warning'">{{ (p.available ?? 0) <= 0 ? 'Out of Stock' : 'Low Stock' }}</lib-badge></td>
            </tr>
            <tr *ngIf="filteredProducts().length <= 0">
              <td colspan="5" class="p-8 text-center text-muted-ink">No products found for this report.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `
})
export class StockReportComponent implements OnInit {
  ngOnInit() { this.admin.loadStaffProducts().subscribe(); void this.loadThreshold(); }
  admin = inject(AdminService);
  private lowStock = inject(LowStockService);
  readonly setting = signal<LowStockThreshold | null>(null);
  readonly threshold = computed(() => this.setting()?.threshold ?? DEFAULT_LOW_STOCK_THRESHOLD);
  readonly canEdit = computed(() => this.admin.session.hasRole('ADMIN') && this.setting() !== null);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly saved = signal(false);
  draftThreshold = '';
  draftReason = '';

  private async loadThreshold() {
    // Staff without inventory access keep the default; the server still classifies storefront stock.
    try { this.setting.set(await this.lowStock.load()); } catch { this.setting.set(null); }
  }
  startEdit() { this.draftThreshold = this.threshold(); this.draftReason = ''; this.error.set(''); this.saved.set(false); this.editing.set(true); }
  async save() {
    const current = this.setting(); if (!current) return;
    this.saving.set(true); this.error.set('');
    try {
      await this.lowStock.save(String(this.draftThreshold ?? ''), current.version, this.draftReason);
      await this.loadThreshold(); this.editing.set(false); this.saved.set(true);
    } catch (e: any) {
      this.error.set(e?.status === 412 ? 'Someone else changed this level. Reload the page and try again.' : e?.error?.detail || e?.message || 'Could not save the low-stock level.');
    } finally { this.saving.set(false); }
  }
  route = inject(ActivatedRoute);

  isOutOfStock = signal(false);

  constructor() {
    this.route.data.subscribe(data => {
      this.isOutOfStock.set(data['type'] === 'out-of-stock');
    });
  }

  filteredProducts = computed(() => {
    const list = this.admin.activeProducts();
    if (this.isOutOfStock()) {
      return list.filter(p => (p.available ?? 0) <= 0);
    }
    const limit = Number(this.threshold());
    return list.filter(p => (p.available ?? 0) > 0 && (p.available ?? 0) <= limit);
  });
}

