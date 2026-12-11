import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { CatalogService, PageHeaderComponent, Product, normalizeSearchTerm, searchTermAliases } from 'shared-ui';
import { ProductCardComponent } from '../products/product-card.component';
import { LucideLoader2 } from '@lucide/angular';

/**
 * SearchComponent (TASK-24)
 * Replaces local PRODUCTS.filter() with GET /api/v1/catalogue/products?q=...
 */
@Component({
  selector: 'app-search',
  standalone: true,
  imports: [CommonModule, ProductCardComponent, PageHeaderComponent, LucideLoader2],
  template: `
    <div class="bg-surface min-h-screen">
      <lib-page-header [title]="headerTitle()" [subtitle]="headerSubtitle()"></lib-page-header>

      <section class="container-page py-6 sm:py-12">
        <!-- Loading -->
        <div *ngIf="catalog.loading()" class="flex justify-center py-20">
          <svg lucideLoader2 class="h-8 w-8 text-brand animate-spin"></svg>
        </div>

        <!-- Results -->
        <ng-container *ngIf="!catalog.loading() && catalog.products().length > 0">
          <div class="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:gap-6 xl:grid-cols-4">
            <app-product-card *ngFor="let p of catalog.products()" [p]="p"></app-product-card>
          </div>
        </ng-container>

        <!-- No results -->
        <ng-container *ngIf="!catalog.loading() && catalog.products().length === 0">
          <div class="rounded-2xl border border-border bg-surface-alt/40 py-16 text-center">
            <p class="text-lg font-semibold text-ink">No products found</p>
            <p class="mt-2 text-sm text-muted-foreground">
              We couldn't find a match{{ term() ? ' for "' + term() + '"' : '' }}.
            </p>
            <button *ngIf="term()" type="button" (click)="clearSearch()"
              class="mt-6 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-deep">
              Clear search
            </button>
          </div>
        </ng-container>
      </section>
    </div>
  `
})
export class SearchComponent implements OnInit {
  catalog = inject(CatalogService);
  route = inject(ActivatedRoute);
  router = inject(Router);

  readonly term = signal('');

  headerTitle = () => this.term() ? `Results for "${this.term()}"` : 'Search Products';
  headerSubtitle = () => this.catalog.totalElements()
    ? `${this.catalog.totalElements()} products found`
    : 'Search our product catalogue';

  ngOnInit() {
    this.route.queryParams.subscribe(params => this.loadSearch(params['q'] ?? ''));
  }

  private loadSearch(q: string) {
    const normalized = normalizeSearchTerm(q);
    this.term.set(normalized);
    if (!normalized) {
      this.catalog.products.set([]);
      this.catalog.totalElements.set(0);
      this.catalog.totalPages.set(0);
      return;
    }

    this.catalog.loadProducts({ q: normalized, size: 30 }).subscribe(page => {
      if (!page.totalElements) {
        this.catalog.loadProducts({ size: 100 }).subscribe(all => {
          const aliases = searchTermAliases(normalized);
          const matches = all.content.filter(product =>
            [product.name, product.sku, product.categoryName]
              .filter(Boolean)
              .map(value => normalizeSearchTerm(String(value)))
              .some(value => aliases.some(alias => value.includes(alias) || alias.includes(value)))
          );
          this.catalog.products.set(matches);
          this.catalog.totalElements.set(matches.length);
          this.catalog.totalPages.set(matches.length ? 1 : 0);
        });
      }
    });
  }

  clearSearch() {
    this.router.navigate(['/products']);
  }
}
