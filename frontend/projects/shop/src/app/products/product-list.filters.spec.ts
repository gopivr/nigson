import '@angular/compiler';
import {Injector, signal} from '@angular/core';
import {ActivatedRoute, Router} from '@angular/router';
import {AnalyticsService, CatalogService} from 'shared-ui';
import {BehaviorSubject, of} from 'rxjs';
import {describe, it, expect, vi} from 'vitest';
import {ProductListComponent, NEW_ARRIVAL_DAYS} from './product-list.component';
import {legacyShopLink} from '../../../../shell/src/app/layout/footer/footer';

function setup(query: Record<string, string>) {
  const page = {content: [], totalElements: 0, totalPages: 0, number: 0, size: 20};
  const catalog = {
    loadProducts: vi.fn(() => of(page)), loadCategories: vi.fn(() => of([])),
    categories: signal([]), products: signal([]), totalElements: signal(0), totalPages: signal(0), currentPage: signal(0),
    loading: signal(false), catalogueUnavailable: signal(false),
  };
  const params = new BehaviorSubject(query);
  const router = {navigate: vi.fn()};
  const injector = Injector.create({providers: [
    {provide: CatalogService, useValue: catalog}, {provide: AnalyticsService, useValue: {viewItemList: vi.fn()}},
    {provide: ActivatedRoute, useValue: {snapshot: {queryParams: query}, queryParams: params}},
    {provide: Router, useValue: router},
    {provide: ProductListComponent, useFactory: () => new ProductListComponent()},
  ]});
  const list = injector.get(ProductListComponent);
  list.ngOnInit();
  return {list, catalog, router};
}

describe('Storefront product filters', () => {
  it('opens new arrivals as the last few days, newest first', () => {
    const {list, catalog} = setup({view: 'new'});
    expect(list.newArrivals()).toBe(true);
    expect(catalog.loadProducts).toHaveBeenLastCalledWith(expect.objectContaining({newWithinDays: NEW_ARRIVAL_DAYS, sort: 'createdAt,desc', inStock: undefined}));
    expect(NEW_ARRIVAL_DAYS).toBe(5);
  });

  it('opens best sellers ordered by units sold', () => {
    const {list, catalog} = setup({sort: 'bestselling'});
    expect(list.sortOrder()).toBe('bestselling');
    expect(catalog.loadProducts).toHaveBeenLastCalledWith(expect.objectContaining({sort: 'bestSelling,desc', newWithinDays: undefined}));
  });

  it('toggles in-stock and new-arrival filters into the request and the URL', () => {
    const {list, catalog, router} = setup({});
    list.toggleInStock();
    expect(catalog.loadProducts).toHaveBeenLastCalledWith(expect.objectContaining({inStock: true}));
    expect(router.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({queryParams: {view: null, stock: 'in'}}));
    list.toggleNewArrivals();
    expect(catalog.loadProducts).toHaveBeenLastCalledWith(expect.objectContaining({inStock: true, newWithinDays: 5}));
    expect(list.hasFilters()).toBe(true);
    list.clearFilters();
    expect(list.newArrivals()).toBe(false);
    expect(list.inStockOnly()).toBe(false);
    expect(catalog.loadProducts).toHaveBeenLastCalledWith(expect.objectContaining({inStock: undefined, newWithinDays: undefined}));
  });
});

describe('Footer shop links', () => {
  it('sends legacy plain /products New Arrivals and Best Sellers links to their listings', () => {
    expect(legacyShopLink('New Arrivals', '/products')).toBe('/products?view=new');
    expect(legacyShopLink('Best Sellers', '/#best-sellers')).toBe('/products?sort=bestselling');
    expect(legacyShopLink('New Arrivals', '/products?categoryId=abc')).toBe('/products?categoryId=abc');
    expect(legacyShopLink('Deals', '/products')).toBe('/products');
  });
});
