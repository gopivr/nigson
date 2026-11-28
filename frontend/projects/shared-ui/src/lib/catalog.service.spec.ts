import '@angular/compiler';
import { Injector } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';

function setup() {
  const http = { get: vi.fn() };
  const injector = Injector.create({
    providers: [
      { provide: HttpClient, useValue: http },
      { provide: CatalogService, useFactory: () => new CatalogService() }
    ]
  });
  return { catalog: injector.get(CatalogService), http };
}

describe('CatalogService recommendations and product lookup', () => {
  it('hydrates PublicItem recommendations with productId into full Product objects', async () => {
    const { catalog, http } = setup();
    const recId = '11111111-2222-3333-4444-555555555502';
    const missingId = '11111111-2222-3333-4444-555555555503';
    http.get.mockImplementation((url: string) => {
      if (url.includes('/recommendations')) {
        return of([
          { productId: recId, name: 'Power Bank 20k', reason: 'RELATED' },
          { productId: missingId, name: 'Unavailable Item', reason: 'RELATED' }
        ]);
      }
      if (url.includes(`/catalogue/products/${recId}`)) {
        return of({
          id: recId,
          name: 'Power Bank 20k',
          description: 'Fast charge',
          categories: [{ id: 'cat-1', name: 'Power Banks' }],
          skus: [{ id: 'sku-2', code: 'PB-20K', available: true, stock: { status: 'IN_STOCK', availableQuantity: '10' } }],
          assets: [{ url: '/assets/pb.jpg' }]
        });
      }
      if (url.includes(`/catalogue/products/${missingId}`)) {
        return throwError(() => new HttpErrorResponse({ status: 404 }));
      }
      if (url.includes('/catalogue/skus/sku-2/price')) {
        return of({ skuId: 'sku-2', unitAmount: '25000.00', currency: 'NGN', minimumQuantity: 1, packMultiple: 1 });
      }
      return of([]);
    });

    const items = await firstValueFrom(catalog.getRecommended('11111111-2222-3333-4444-555555555501'));
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe(recId);
    expect(items[0].skuId).toBe('sku-2');
    expect(items[0].stockStatus).toBe('IN_STOCK');
    expect(items[0].priceMinorUnits).toBe(2500000);
  });

  it('rejects missing or blank idOrSku cleanly instead of throwing TypeError', async () => {
    const { catalog } = setup();
    await expect(firstValueFrom(catalog.getProduct(undefined as any))).rejects.toThrow('PRODUCT_ID_REQUIRED');
    await expect(firstValueFrom(catalog.getProduct('   '))).rejects.toThrow('PRODUCT_ID_REQUIRED');
  });
});
