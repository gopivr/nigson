import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AdminService, CatalogService } from 'shared-ui';
import { AdminReviewsComponent } from './reviews.component';

describe('AdminService.loadStaffReviews and AdminReviewsComponent', () => {
  it('maps real backend review states, resolves product names/SKUs, and filters by status', async () => {
    const service = Object.create(AdminService.prototype) as AdminService;
    const http = {
      get: vi.fn((url: string) =>
        url.startsWith('/api/v1/staff/reviews')
          ? of({
              items: [
                { id: 'r1', productId: 'p1', kind: 'PRODUCT', title: 'Great', body: 'Works well', rating: 5, state: 'PUBLISHED', verifiedPurchase: true, version: 1 },
                { id: 'r2', productId: 'p1', kind: 'PRODUCT', title: null, body: 'Pending check', rating: 4, state: 'PENDING', verifiedPurchase: true, version: 0 },
                { id: 'r3', productId: null, kind: 'TESTIMONIAL', title: null, body: 'Love Nigson', rating: null, state: 'REJECTED', verifiedPurchase: false, version: 1 },
                { id: 'r4', productId: 'p2', kind: 'PRODUCT', title: null, body: 'Removed', rating: 2, state: 'WITHDRAWN', verifiedPurchase: false, version: 2 }
              ],
              totalPages: 1
            })
          : of({ items: [], totalPages: 1 })
      )
    };
    Object.assign(service, {
      http,
      products: signal([{ id: 'p1', name: 'Power Bank, 10,000mAh', sku: 'PB-10K' }]),
      catalog: { products: signal([{ id: 'p2', name: 'Solar Inverter', sku: 'INV-5K' }]) },
      reviews: signal([]),
      errors: signal({})
    });

    const mapped = await firstValueFrom(service.loadStaffReviews());
    expect(mapped.map(r => r.status)).toEqual(['Published', 'Pending', 'Rejected', 'Withdrawn']);
    expect(mapped[0]).toMatchObject({ product: 'Power Bank, 10,000mAh', sku: 'PB-10K', title: 'Great', verifiedPurchase: true });
    expect(mapped[3]).toMatchObject({ product: 'Solar Inverter', sku: 'INV-5K' });

    const catalog = {
      products: signal([{ id: 'p2', name: 'Solar Inverter', sku: 'INV-5K' }]),
      loadProducts: vi.fn(() => of({ content: [] }))
    };
    const adminMock = {
      reviews: signal(mapped),
      products: signal([{ id: 'p1', name: 'Power Bank, 10,000mAh', sku: 'PB-10K' }]),
      loadStaffReviews: vi.fn(() => of(mapped)),
      moderateReview: vi.fn(() => throwError(() => ({ error: { detail: 'Transition not allowed.' } })))
    };
    const injector = Injector.create({
      providers: [
        { provide: AdminService, useValue: adminMock },
        { provide: CatalogService, useValue: catalog },
        { provide: AdminReviewsComponent, useFactory: () => new AdminReviewsComponent() }
      ]
    });
    const comp = injector.get(AdminReviewsComponent);
    comp.statusFilter.set('Pending');
    expect(comp.filteredReviews().map(r => r.id)).toEqual(['r2']);
    expect(comp.productInfo(mapped[2])).toEqual({ name: 'Storefront Testimonial', sku: '' });

    comp.moderate('r2', 'PUBLISH');
    expect(comp.actionError()).toBe('Transition not allowed.');
  });
});
