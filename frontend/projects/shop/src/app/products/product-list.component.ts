import { Component, computed, inject, OnInit, OnDestroy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { LucideSearch, LucideLoader2 } from '@lucide/angular';
import { AnalyticsService, CatalogService, Product, trackedProduct, normalizeSearchTerm, searchTermAliases } from 'shared-ui';
import { ProductCardComponent } from './product-card.component';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { Subject, Subscription } from 'rxjs';

function querySort(value: string): string | undefined {
  switch (value) {
    case 'newest': return 'createdAt,desc';
    // Units on paid, processing, shipped or delivered orders, highest first.
    case 'bestselling': return 'bestSelling,desc';
    // Catalogue API does not expose price as an allowed server sort field.
    // Price sorting is applied after the price-enriched response arrives.
    default: return undefined;
  }
}

function normalizeSort(value: string): string {
  return ['recommended', 'newest', 'bestselling', 'price_asc', 'price_desc'].includes(value) ? value : 'recommended';
}

/** "New arrivals" means products added to the catalogue in the last few days. */
export const NEW_ARRIVAL_DAYS = 5;

/**
 * Robust category resolver that matches UUIDs, exact category names/slugs,
 * typo-tolerant prefix matches (e.g. 'Earbudsj' -> 'Earbuds'),
 * and common storefront CMS aliases (e.g. 'Home Chargers' -> 'Chargers').
 */
export function resolveCategory(rawCategory: string, categories: { id: string; name: string; slug?: string }[]): string | null {
  if (!rawCategory || !categories?.length) return null;
  const trimmed = rawCategory.trim();

  // 1. Direct UUID match
  if (/^[0-9a-f-]{36}$/i.test(trimmed)) {
    const byId = categories.find(c => c.id.toLowerCase() === trimmed.toLowerCase());
    return byId ? byId.id : trimmed;
  }

  const norm = trimmed.toLowerCase();

  // 2. Exact match on name or slug
  const exact = categories.find(c => c.name.toLowerCase() === norm || c.slug?.toLowerCase() === norm);
  if (exact) return exact.id;

  // 3. Cleaned match (strip trailing non-alphanumeric or stray characters)
  const cleaned = norm.replace(/[^a-z0-9\s]/g, '').trim();
  const cleanedMatch = categories.find(c => {
    const cName = c.name.toLowerCase();
    const cSlug = (c.slug || '').toLowerCase();
    return cName === cleaned || cSlug === cleaned;
  });
  if (cleanedMatch) return cleanedMatch.id;

  // 4. StartsWith / Prefix match (e.g. 'earbudsj' starts with 'earbuds')
  const prefixMatch = categories.find(c => {
    const cName = c.name.toLowerCase();
    return norm.startsWith(cName) || cName.startsWith(norm) ||
           cleaned.startsWith(cName) || cName.startsWith(cleaned);
  });
  if (prefixMatch) return prefixMatch.id;

  // 5. Semantic aliases for known storefront categories (sorted longest to shortest so specific phrases match first)
  const aliasMap: Record<string, string> = {
    'power strips': 'extension sockets',
    'power strip': 'extension sockets',
    'surge protector': 'extension sockets',
    'extension sockets': 'extension sockets',
    'sockets': 'extension sockets',
    'wireless chargers': 'wireless chargers',
    'wireless charger': 'wireless chargers',
    'home chargers': 'chargers',
    'car chargers': 'chargers',
    'car accessories': 'power and accessories',
    'mobile accessories': 'cables',
    'power banks': 'power banks',
    'power bank': 'power banks',
    'earbudsj': 'earbuds',
    'earbuds': 'earbuds',
    'earbud': 'earbuds',
    'headphone': 'earbuds',
    'chargers': 'chargers',
    'charger': 'chargers',
    'charging': 'chargers',
    'cables': 'cables',
    'cable': 'cables',
    'power': 'power banks',
    'audio': 'audio',
    'wireless': 'wireless chargers',
    'smartphones': 'smartphones',
    'smartphone': 'smartphones',
    'laptops': 'laptops',
    'laptop': 'laptops',
    'tablets': 'tablets',
    'tablet': 'tablets',
    'gaming': 'gaming',
    'storage': 'storage',
    'networking': 'networking'
  };

  const sortedAliases = Object.entries(aliasMap).sort((a, b) => b[0].length - a[0].length);
  for (const [key, targetCat] of sortedAliases) {
    if (norm.includes(key) || key.includes(norm) || cleaned.includes(key)) {
      const targetFound = categories.find(c => c.name.toLowerCase() === targetCat || c.slug?.toLowerCase() === targetCat);
      if (targetFound) return targetFound.id;
    }
  }

  // 6. Contains / Substring match (e.g. 'home chargers' contains 'chargers')
  const containsMatch = categories.find(c => {
    const cName = c.name.toLowerCase();
    return norm.includes(cName) || cName.includes(norm);
  });
  if (containsMatch) return containsMatch.id;

  return null;
}

/**
 * ProductListComponent (TASK-15, TASK-17, TASK-23)
 *
 * Loads all catalog products & categories from backend:
 *  - GET /api/v1/catalogue/products?q=...&categoryId=...
 *  - GET /api/v1/catalogue/categories
 */
@Component({
  selector: 'app-product-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, LucideSearch, LucideLoader2, ProductCardComponent],
  template: `
    <div class="min-h-screen bg-background">
      <header class="bg-surface-alt border-b border-border py-6 md:py-8">
        <div class="container-page text-center">
          <span class="inline-block px-3 py-1 rounded-full bg-brand/10 text-brand text-xs font-bold uppercase tracking-widest mb-4">
            {{ newArrivals() ? 'New arrivals' : sortOrder() === 'bestselling' ? 'Best sellers' : 'Product Catalog' }}
          </span>
          <h1 class="text-3xl md:text-5xl font-extrabold text-ink tracking-tight mb-4">
            Phone accessories, power solutions &amp; FMCG.
          </h1>
          <p class="text-muted-foreground text-sm md:text-base max-w-2xl mx-auto">
            Phone accessories and everyday essentials, delivered across Nigeria. Buying in bulk? <a routerLink="/quote" class="font-semibold text-brand">Request wholesale pricing</a>.
          </p>
        </div>
      </header>

      <section class="container-page py-6 sm:py-12">
        <!-- Search bar -->
        <div class="flex flex-col md:flex-row md:items-center gap-3 mb-4 sm:mb-8">
          <div class="relative flex-1">
            <svg lucideSearch class="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground"></svg>
            <input
              [ngModel]="searchQuery()"
              (ngModelChange)="onSearch($event)"
              placeholder="Search by name, SKU or feature..."
              class="w-full rounded-full border border-border bg-background pl-11 pr-4 py-2.5 sm:py-3 text-sm focus:outline-none focus:border-brand"
            />
          </div>
          <label class="flex shrink-0 items-center gap-2 text-sm font-semibold text-ink">
            <span class="sr-only sm:not-sr-only">Sort by</span>
            <select [ngModel]="sortOrder()" (ngModelChange)="selectSort($event)" aria-label="Sort products" class="min-h-[44px] rounded-full border border-border bg-background px-4 py-2 text-sm focus:border-brand focus:outline-none">
              <option value="recommended">Recommended</option>
              <option value="newest">Newest</option>
              <option value="bestselling">Best selling</option>
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
            </select>
          </label>
        </div>

        <!-- Filters (kept in the URL: ?view=new, ?stock=in) -->
        <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-3 sm:mb-4" role="group" aria-label="Filter products">
          <span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground mr-1">Filter</span>
          <button type="button" (click)="toggleNewArrivals()" [attr.aria-pressed]="newArrivals()"
            [ngClass]="newArrivals() ? 'bg-brand text-white border-brand' : 'border-border text-muted-foreground hover:border-brand hover:text-brand'"
            class="min-h-[44px] rounded-full border px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors">New arrivals (last {{ newArrivalDays }} days)</button>
          <button type="button" (click)="toggleInStock()" [attr.aria-pressed]="inStockOnly()"
            [ngClass]="inStockOnly() ? 'bg-brand text-white border-brand' : 'border-border text-muted-foreground hover:border-brand hover:text-brand'"
            class="min-h-[44px] rounded-full border px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors">In stock only</button>
          <button *ngIf="hasFilters()" type="button" (click)="clearFilters()" class="min-h-[44px] px-2 text-xs sm:text-sm font-semibold text-brand hover:underline">Clear all</button>
        </div>

        <!-- Category chips from backend (all available categories) -->
        <div class="flex flex-wrap gap-1.5 sm:gap-2 mb-6 sm:mb-10">
          <button
            (click)="selectCategory(null)"
            [ngClass]="activeCategory() === null ? 'bg-ink text-background border-ink' : 'border-border text-muted-foreground hover:border-brand hover:text-brand'"
            class="min-h-[44px] rounded-full border px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors"
          >All</button>
          <button
            *ngFor="let c of catalog.categories()"
            (click)="selectCategory(c.id)"
            [ngClass]="activeCategory() === c.id ? 'bg-ink text-background border-ink' : 'border-border text-muted-foreground hover:border-brand hover:text-brand'"
            class="min-h-[44px] rounded-full border px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors"
          >{{ c.name }}</button>
        </div>

        <!-- Catalogue not activated for this market -->
        <div *ngIf="!catalog.loading() && catalog.catalogueUnavailable()" class="rounded-2xl border border-border bg-surface-alt px-6 py-16 text-center">
          <h2 class="text-xl md:text-2xl font-bold text-ink mb-3">Catalogue is not available yet</h2>
          <p class="mx-auto max-w-xl text-sm md:text-base text-muted-foreground">
            The Nigeria market has not been activated for selling, so products and categories cannot be shown.
            Please check back later or contact us if you expected the store to be open.
          </p>
        </div>

        <!-- Loading state -->
        <div *ngIf="!catalog.catalogueUnavailable() && catalog.loading()" class="flex items-center justify-center py-20">
          <svg lucideLoader2 class="h-8 w-8 text-brand animate-spin"></svg>
        </div>

        <!-- Empty state -->
        <div *ngIf="!catalog.catalogueUnavailable() && !catalog.loading() && catalog.products().length === 0" class="mx-auto max-w-lg py-16 text-center">
          <p class="text-lg font-bold text-ink">{{ searchQuery() ? 'No products match “' + searchQuery() + '”' : newArrivals() ? 'No new arrivals in the last ' + newArrivalDays + ' days' : inStockOnly() ? 'Nothing in stock here right now' : 'No products in this category yet' }}</p>
          <p class="mt-2 text-sm text-muted-foreground">Check the spelling, try a shorter word, or browse a category below.</p>
          <div class="mt-6 flex flex-wrap justify-center gap-2">
            <button *ngIf="hasFilters()" type="button" (click)="clearFilters()" class="min-h-[44px] rounded-full bg-ink px-5 text-sm font-semibold text-white">Show all products</button>
            <button *ngFor="let c of catalog.categories().slice(0, 4)" type="button" (click)="clearSearchInto(c.id)" class="min-h-[44px] rounded-full border border-border px-4 text-sm font-medium hover:border-brand hover:text-brand">{{ c.name }}</button>
          </div>
          <p class="mt-6 text-sm text-muted-foreground">Can't find it? <a routerLink="/contact" class="font-semibold text-brand">Contact us</a> and we'll help.</p>
          <a href="https://wa.me/2348073467809" target="_blank" rel="noopener noreferrer" class="mt-3 inline-flex min-h-[44px] items-center rounded-full border border-brand px-4 py-2 text-sm font-semibold text-brand hover:bg-brand hover:text-white">Ask on WhatsApp</a>
        </div>

        <!-- Product grid -->
        <div *ngIf="!catalog.loading() && catalog.products().length > 0" class="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:gap-6 xl:grid-cols-4">
          <app-product-card *ngFor="let p of catalog.products()" [p]="p"></app-product-card>
        </div>

        <!-- Pagination -->
        <div *ngIf="catalog.totalPages() > 1" class="mt-10 flex items-center justify-center gap-2">
          <button
            (click)="changePage(catalog.currentPage() - 1)"
            [disabled]="catalog.currentPage() === 0"
            class="rounded-full border border-border px-4 py-2 text-sm font-semibold disabled:opacity-40 hover:border-brand hover:text-brand transition-colors"
          >Previous</button>
          <span class="text-sm text-muted-foreground">
            Page {{ catalog.currentPage() + 1 }} of {{ catalog.totalPages() }}
          </span>
          <button
            (click)="changePage(catalog.currentPage() + 1)"
            [disabled]="catalog.currentPage() >= catalog.totalPages() - 1"
            class="rounded-full border border-border px-4 py-2 text-sm font-semibold disabled:opacity-40 hover:border-brand hover:text-brand transition-colors"
          >Next</button>
        </div>
      </section>
    </div>
  `
})
export class ProductListComponent implements OnInit, OnDestroy {
  catalog = inject(CatalogService);
  private analytics = inject(AnalyticsService, { optional: true });
  route = inject(ActivatedRoute);
  router = inject(Router);

  readonly searchQuery = signal('');
  readonly activeCategory = signal<string | null>(null);
  readonly sortOrder = signal('recommended');
  readonly newArrivals = signal(false);
  readonly inStockOnly = signal(false);
  readonly newArrivalDays = NEW_ARRIVAL_DAYS;
  readonly hasFilters = computed(() => !!(this.searchQuery() || this.activeCategory() || this.newArrivals() || this.inStockOnly()));
  private searchSubject = new Subject<string>();
  private subs = new Subscription();

  ngOnInit() {
    // Header search lands here as /products?q=…; apply it like the listing's own search box.
    const initialQuery = normalizeSearchTerm(String(this.route.snapshot.queryParams['q'] ?? '').slice(0, 100));
    this.searchQuery.set(initialQuery);
    const initialParam = this.route.snapshot.queryParams['categoryId'] || this.route.snapshot.queryParams['category'] || null;
    this.sortOrder.set(normalizeSort(String(this.route.snapshot.queryParams['sort'] || 'recommended')));
    this.newArrivals.set(this.route.snapshot.queryParams['view'] === 'new');
    this.inStockOnly.set(this.route.snapshot.queryParams['stock'] === 'in');

    // 1. Always fetch all real categories from backend on initialization
    this.catalog.loadCategories().subscribe(cats => {
      if (initialParam && cats?.length) {
        const resolvedId = resolveCategory(initialParam, cats);
        this.activeCategory.set(resolvedId);
        this.loadProducts(0);
      }
    });

    // If no initial category parameter was passed, load all products immediately
    if (!initialParam) {
      this.activeCategory.set(null);
      this.loadProducts(0);
    }

    // 2. Listen to route query param changes (e.g. clicking category links while on the page)
    this.subs.add(
      this.route.queryParams.subscribe(params => {
        const catParam = params['categoryId'] || params['category'] || null;
        const currentCats = this.catalog.categories();
        const q = normalizeSearchTerm(String(params['q'] ?? '').slice(0, 100));
        const sort = normalizeSort(String(params['sort'] || 'recommended'));
        const newOnly = params['view'] === 'new', stockOnly = params['stock'] === 'in';
        const sortChanged = sort !== this.sortOrder() || newOnly !== this.newArrivals() || stockOnly !== this.inStockOnly();
        if (sortChanged) { this.sortOrder.set(sort); this.newArrivals.set(newOnly); this.inStockOnly.set(stockOnly); }
        if (q !== this.searchQuery().trim()) {
          this.searchQuery.set(q);
          if (!currentCats?.length || (catParam ? resolveCategory(catParam, currentCats) : null) === this.activeCategory()) this.loadProducts(0);
        }

        if (currentCats && currentCats.length > 0) {
          const resolvedId = catParam ? resolveCategory(catParam, currentCats) : null;
          if (resolvedId !== this.activeCategory()) {
            this.activeCategory.set(resolvedId);
            this.loadProducts(0);
          }
        }
        if (sortChanged) this.loadProducts(0);
      })
    );

    // 3. Debounced search
    this.subs.add(
      this.searchSubject.pipe(
        debounceTime(350),
        distinctUntilChanged()
      ).subscribe(q => {
        this.searchQuery.set(q);
        this.loadProducts(0);
        // Keep the URL shareable and in step with the box (the query-param listener sees no change).
        this.router.navigate([], { relativeTo: this.route, queryParams: { q: q.trim() || null, sort: this.sortOrder() === 'recommended' ? null : this.sortOrder() }, queryParamsHandling: 'merge', replaceUrl: true });
      })
    );
  }

  ngOnDestroy() {
    this.subs.unsubscribe();
  }

  onSearch(q: string) {
    this.searchSubject.next(normalizeSearchTerm(q));
  }

  clearFilters() {
    this.searchQuery.set('');
    this.newArrivals.set(false);
    this.inStockOnly.set(false);
    this.selectCategory(null);
  }

  toggleNewArrivals() {
    this.newArrivals.update(value => !value);
    this.syncFilterParams();
  }

  toggleInStock() {
    this.inStockOnly.update(value => !value);
    this.syncFilterParams();
  }

  private syncFilterParams() {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { view: this.newArrivals() ? 'new' : null, stock: this.inStockOnly() ? 'in' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
    this.loadProducts(0);
  }

  clearSearchInto(categoryId: string) {
    this.searchQuery.set('');
    this.selectCategory(categoryId);
  }

  selectCategory(categoryId: string | null) {
    this.activeCategory.set(categoryId);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { ...(categoryId ? { categoryId } : {}), ...(this.searchQuery() ? { q: this.searchQuery() } : {}), ...(this.sortOrder() !== 'recommended' ? { sort: this.sortOrder() } : {}), ...(this.newArrivals() ? { view: 'new' } : {}), ...(this.inStockOnly() ? { stock: 'in' } : {}) },
      queryParamsHandling: 'replace'
    });
    this.loadProducts(0);
  }

  changePage(page: number) {
    this.loadProducts(page);
  }

  selectSort(sort: string) {
    this.sortOrder.set(normalizeSort(sort || 'recommended'));
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { sort: this.sortOrder() === 'recommended' ? null : this.sortOrder() },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
    this.loadProducts(0);
  }

  private loadProducts(page = 0) {
    const activeCat = this.activeCategory();
    const categoryUuid = (activeCat && /^[0-9a-f-]{36}$/i.test(activeCat)) ? activeCat : undefined;

    const query = normalizeSearchTerm(this.searchQuery());
    this.catalog.loadProducts({
      q: query || undefined,
      categoryId: categoryUuid,
      // New arrivals read newest-first unless the shopper picked another order.
      sort: querySort(this.sortOrder()) ?? (this.newArrivals() ? 'createdAt,desc' : undefined),
      newWithinDays: this.newArrivals() ? NEW_ARRIVAL_DAYS : undefined,
      inStock: this.inStockOnly() || undefined,
      page,
      // Keep the normal page size so pagination remains available. The
      // selected price order is applied to the returned price-enriched page.
      size: 20,
    }).subscribe(result => {
      if (this.sortOrder() === 'price_asc' || this.sortOrder() === 'price_desc') {
        const direction = this.sortOrder() === 'price_asc' ? 1 : -1;
        const sorted = [...this.catalog.products()].sort((a, b) =>
          ((a.priceMinorUnits ?? a.price ?? 0) - (b.priceMinorUnits ?? b.price ?? 0)) * direction
        );
        this.catalog.products.set(sorted);
      }
      // The typo-tolerant fallback widens to the whole catalogue, so only use it without filters.
      if (query && !result.totalElements && !this.newArrivals() && !this.inStockOnly()) {
        this.catalog.loadProducts({ page: 0, size: 100 }).subscribe(all => {
          const aliases = searchTermAliases(query);
          const matches = all.content.filter(product => {
            const fields = [product.name, product.sku, product.categoryName, ...(product.tags || [])].filter(Boolean).map(value => normalizeSearchTerm(String(value)));
            return aliases.some(alias => fields.some(field => field.includes(alias) || alias.includes(field)));
          });
          this.catalog.products.set(matches);
          this.catalog.totalElements.set(matches.length);
          this.catalog.totalPages.set(matches.length ? 1 : 0);
        });
      }
      this.analytics?.viewItemList(query ? 'Search results' : 'Product list', (result?.content ?? []).map(p => trackedProduct(p)));
    });
  }
}
