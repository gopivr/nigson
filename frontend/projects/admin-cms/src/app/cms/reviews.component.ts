import { Component, signal, computed, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AdminHeadingComponent, BadgeComponent, AdminService, AdminReview, CatalogService, statusTone } from 'shared-ui';
import { LucideCheck, LucideTrash2 } from '@lucide/angular';

@Component({
  selector: 'app-admin-reviews',
  standalone: true,
  imports: [CommonModule, FormsModule, AdminHeadingComponent, BadgeComponent, LucideCheck, LucideTrash2],
  template: `
    <lib-admin-heading title="Customer Reviews" subtitle="Moderate and respond to product reviews."></lib-admin-heading>

    <div *ngIf="actionError()" role="alert" class="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
      {{ actionError() }}
    </div>

    <div class="rounded-2xl border border-hairline bg-white shadow-sm overflow-hidden">
      <div class="flex items-center gap-4 border-b border-hairline p-4 bg-surface/50">
        <select [ngModel]="statusFilter()" (ngModelChange)="statusFilter.set($event)" class="rounded-xl border border-hairline bg-white px-4 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20">
          <option value="All">All Reviews</option>
          <option value="Pending">Pending</option>
          <option value="Published">Published</option>
          <option value="Withdrawn">Withdrawn</option>
          <option value="Rejected">Rejected</option>
        </select>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full min-w-[720px] text-left text-sm text-ink">
          <thead class="border-b border-hairline bg-surface-alt/50 text-[10px] font-bold uppercase tracking-widest text-muted-ink">
            <tr>
              <th class="px-6 py-4">Customer</th>
              <th class="px-6 py-4">Product</th>
              <th class="px-6 py-4">Rating & Review</th>
              <th class="px-6 py-4">Status</th>
              <th class="px-6 py-4">Type</th>
              <th class="px-6 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-hairline">
            <tr *ngFor="let r of filteredReviews()" class="transition-colors hover:bg-surface-alt/30">
              <td class="px-6 py-4 font-bold">{{ r.author }}</td>
              <td class="px-6 py-4">
                <p class="font-medium text-ink">{{ productInfo(r).name }}</p>
                <p *ngIf="productInfo(r).sku" class="text-[11px] uppercase tracking-wider text-muted-ink">{{ productInfo(r).sku }}</p>
              </td>
              <td class="px-6 py-4 max-w-sm">
                <div *ngIf="r.rating !== null && r.rating !== undefined; else unrated" class="flex text-amber-400 mb-1">
                  <span *ngFor="let s of [1,2,3,4,5]">
                    <svg *ngIf="s <= r.rating" viewBox="0 0 24 24" fill="currentColor" class="h-3 w-3"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
                    <svg *ngIf="s > r.rating" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3 w-3"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
                  </span>
                </div>
                <ng-template #unrated>
                  <span class="mb-1 inline-block text-[11px] font-medium text-muted-ink">Unrated</span>
                </ng-template>
                <p *ngIf="r.title" class="text-xs font-bold text-ink mb-0.5">{{ r.title }}</p>
                <p class="text-xs text-ink/80 line-clamp-2">{{ r.text }}</p>
              </td>
              <td class="px-6 py-4"><lib-badge [tone]="statusTone(r.status)">{{ r.status }}</lib-badge></td>
              <td class="px-6 py-4 whitespace-nowrap text-xs">
                <span class="font-semibold text-ink">{{ r.kind === 'TESTIMONIAL' ? 'Testimonial' : 'Product' }}</span>
                <span *ngIf="r.verifiedPurchase" class="mt-1 block text-[11px] font-medium text-emerald-700">Verified purchase</span>
              </td>
              <td class="px-6 py-4 text-right">
                <div class="flex items-center justify-end gap-2">
                  <button *ngIf="r.status === 'Pending'" (click)="moderate(r.id, 'PUBLISH')" class="grid h-8 w-8 place-items-center rounded-lg text-muted-ink transition-colors hover:bg-emerald-100 hover:text-emerald-600" title="Approve">
                    <svg lucideCheck class="h-4 w-4"></svg>
                  </button>
                  <button *ngIf="r.status === 'Published'" (click)="moderate(r.id, 'WITHDRAW')" class="grid h-8 w-8 place-items-center rounded-lg text-muted-ink transition-colors hover:bg-amber-100 hover:text-amber-600" title="Withdraw">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4"><path d="M13.875 18.825A10.05 10.05 0 0 1 12 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 0 1 1.563-3.029m5.858.908a3 3 0 1 1 4.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18M15.364 8.636A10.076 10.076 0 0 1 21.543 12c-1.275 4.057-5.065 7-9.543 7a9.97 9.97 0 0 1-2.545-.333"/></svg>
                  </button>
                  <button *ngIf="r.status === 'Pending'" (click)="rejectReview(r.id)" class="grid h-8 w-8 place-items-center rounded-lg text-muted-ink transition-colors hover:bg-rose-100 hover:text-rose-600" title="Reject">
                    <svg lucideTrash2 class="h-4 w-4"></svg>
                  </button>
                  <span *ngIf="r.status === 'Withdrawn' || r.status === 'Rejected'" class="text-xs text-muted-ink">Moderated</span>
                </div>
              </td>
            </tr>
            <tr *ngIf="filteredReviews().length === 0">
              <td colspan="6" class="p-8 text-center text-muted-ink">No reviews found.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `
})
export class AdminReviewsComponent implements OnInit {
  admin = inject(AdminService);
  catalog = inject(CatalogService);
  statusFilter = signal('All');
  actionError = signal('');
  statusTone = statusTone;

  ngOnInit() {
    this.admin.loadStaffReviews().subscribe();
    if (!this.admin.products().length && !this.catalog.products().length) {
      this.catalog.loadProducts({ size: 100 }).subscribe();
    }
  }

  filteredReviews = computed(() => {
    const s = this.statusFilter();
    const list = this.admin.reviews();
    return s === 'All' ? list : list.filter(r => r.status === s);
  });

  productInfo(r: AdminReview): { name: string; sku: string } {
    if (r.kind === 'TESTIMONIAL' && !r.productId) {
      return { name: 'Storefront Testimonial', sku: '' };
    }
    if (!r.productId) {
      return { name: r.product || '—', sku: r.sku || '' };
    }
    const staffMatch = this.admin.products().find(p => p.id === r.productId);
    if (staffMatch) {
      return { name: staffMatch.name, sku: staffMatch.sku || '' };
    }
    const publicMatch = this.catalog.products().find(p => p.id === r.productId);
    if (publicMatch) {
      return { name: publicMatch.name, sku: publicMatch.sku || '' };
    }
    return { name: r.product || r.productId, sku: r.sku || '' };
  }

  moderate(id: string, decision: 'PUBLISH' | 'WITHDRAW') {
    this.actionError.set('');
    this.admin.moderateReview(id, decision).subscribe({
      error: err => this.actionError.set(err?.error?.detail || err?.message || 'Unable to update review status.')
    });
  }

  rejectReview(id: string) {
    if (!confirm('Reject this pending review?')) return;
    this.actionError.set('');
    this.admin.moderateReview(id, 'REJECT').subscribe({
      error: err => this.actionError.set(err?.error?.detail || err?.message || 'Unable to reject review.')
    });
  }
}
