import { Component, Input, inject, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CatalogService, Product } from '../catalog.service';
import { ShopService } from '../shop.service';
import { SessionService } from '../session.service';
import { QtyStepperComponent } from '../qty-stepper/qty-stepper.component';
import { WishlistButtonComponent } from '../wishlist-button.component';
import { StockStatusComponent } from '../stock-status.component';

/**
 * ProductCardComponent (TASK-19, TASK-20, TASK-21)
 *
 * - Route uses product UUID (/products/:id)
 * - Uses shared ui-qty-stepper component for Add to Cart & live quantity counting
 * - Count stays synchronized reactively across every page (cards, details, cart, checkout)
 */
@Component({
  selector: 'app-product-card',
  standalone: true,
  imports: [CommonModule, RouterLink, QtyStepperComponent, WishlistButtonComponent, StockStatusComponent],
  template: `
    <div class="group flex min-w-0 flex-col text-left rounded-xl sm:rounded-2xl border border-border bg-background overflow-hidden hover:shadow-elegant hover:-translate-y-1 transition-all h-full">
      <!-- Image + floating category pill -->
      <a [routerLink]="['/products', p.id]" class="block aspect-[4/3] bg-surface-alt relative overflow-hidden" [attr.title]="p.name">
        <img
          [src]="primaryImage()"
          [alt]="p.name"
          loading="lazy"
          class="absolute inset-0 h-full w-full object-cover transition-transform duration-[1200ms] group-hover:scale-105"
        />
        <span class="absolute top-2 left-2 sm:top-3 sm:left-3 max-w-[calc(100%-1rem)] truncate rounded-full bg-white/95 backdrop-blur px-2 py-0.5 sm:px-3 sm:py-1 text-[9px] sm:text-[10px] font-semibold uppercase tracking-wider sm:tracking-widest text-brand shadow-sm">
          {{ p.categoryName ?? 'Product' }}
        </span>
      </a>

      <!-- Route uses product UUID (id) -->
      <div class="flex-1 min-w-0 px-2.5 pt-2.5 sm:px-5 sm:pt-4 flex flex-col">
        <div class="flex min-w-0 items-center justify-between gap-1.5 sm:gap-2">
          <a [routerLink]="['/products', p.id]" class="min-w-0 text-[10px] sm:text-[11px] uppercase tracking-wider sm:tracking-widest text-muted-foreground truncate hover:text-brand transition-colors">
            {{ p.sku }}
          </a>
          <ui-wishlist-button
            [compact]="true"
            [productId]="p.id"
            [skuId]="resolvedSkuId() || p.skuId"
          ></ui-wishlist-button>
        </div>

        <a [routerLink]="['/products', p.id]" class="text-left flex-1 flex flex-col min-w-0" [attr.title]="p.name">
          <h3 class="mt-1 sm:mt-1.5 text-xs sm:text-base lg:text-lg font-semibold leading-snug line-clamp-2 min-h-[2.1rem] sm:min-h-[2.75rem] group-hover:text-brand transition-colors">{{ p.name }}</h3>
          <div class="mt-2 sm:mt-3 flex flex-wrap items-end justify-between gap-1.5 sm:gap-2">
            <div class="min-w-0">
              <p class="text-[9px] sm:text-[11px] uppercase tracking-wider sm:tracking-widest text-muted-foreground">{{ session.priceHeading((p.quoteSkus?.length ?? 0) > 1 ? 'Starting from' : 'Price') }}</p>
              <ng-container *ngIf="!priceLoading()">
                <p class="mt-0.5 text-sm sm:text-[22px] font-bold text-[#D62828] leading-tight truncate">
                  {{ priceMinorUnits() === null ? session.unpricedText(displayPrice()) : displayPrice() }}
                </p>
              </ng-container>
              <p *ngIf="priceLoading()" class="mt-1 h-5 sm:h-7 w-20 sm:w-28 animate-pulse rounded-lg bg-surface-alt"></p>
            </div>
            <ui-stock-status class="shrink-0" [status]="p.stockStatus"></ui-stock-status>
          </div>
          <p *ngIf="priceMinorUnits() !== null && minimumQuantity() > 1" class="mt-1.5 sm:mt-2 text-[11px] sm:text-xs font-semibold">Minimum {{ minimumQuantity() }} units<span *ngIf="packMultiple() > 1">; multiples of {{ packMultiple() }}</span>.</p>
          <div *ngIf="!compact" class="hidden sm:block mt-2.5">
            <p class="text-sm text-muted-foreground leading-relaxed line-clamp-2">{{ p.description }}</p>
          </div>
        </a>
      </div>

      <!-- Action Area: View Details + ui-qty-stepper Add to Cart component -->
      <div class="mt-auto px-2.5 pb-2.5 pt-2 sm:px-5 sm:pb-4 sm:pt-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 sm:gap-2">
        <a
          [routerLink]="['/products', p.id]"
          title="View product details"
          aria-label="View details"
          class="order-2 sm:order-1 inline-flex h-7 sm:h-8 items-center justify-center shrink-0 rounded-full border border-hairline px-2.5 sm:px-3 text-[11px] sm:text-xs font-semibold text-ink hover:border-brand hover:text-brand transition-colors"
        >
          View Details
        </a>
        <div class="order-1 sm:order-2 flex-1 min-w-0">
          <ui-qty-stepper
            *ngIf="priceMinorUnits() !== null"
            [product]="productForStepper()"
            [image]="primaryImage()"
            [compact]="true"
          ></ui-qty-stepper>
          <p *ngIf="priceMinorUnits()===null && p.stockStatus==='OUT_OF_STOCK'" class="text-xs sm:text-sm font-semibold text-muted-ink text-center sm:text-left">Out of stock</p>
        </div>
      </div>
    </div>
  `
})
export class ProductCardComponent implements OnInit {
  @Input({ required: true }) p!: Product;
  @Input() compact = false;

  catalog = inject(CatalogService);
  shop = inject(ShopService);
  readonly session = inject(SessionService);

  readonly priceLoading = signal(true);
  readonly displayPrice = signal('Contact for price');
  readonly priceMinorUnits = signal<number | null>(null);
  readonly minimumQuantity = signal(1);
  readonly packMultiple = signal(1);
  readonly resolvedSkuId = signal<string | null>(null);

  productForStepper = computed(() => {
    const skuId = this.resolvedSkuId() || (this.p.skuId && this.p.skuId !== this.p.id ? this.p.skuId : null) || this.p.id;
    const minor = this.priceMinorUnits() ?? 0;
    return {
      ...this.p,
      skuId: skuId,
      sku: this.p.sku,
      id: this.p.id,
      name: this.p.name,
      categoryName: this.p.categoryName || 'General',
      imageUrl: this.primaryImage(),
      minimumQuantity: this.minimumQuantity(),
      packMultiple: this.packMultiple(),
      priceMinorUnits: minor,
      price: minor / 100
    };
  });

  ngOnInit() {
    const loadPrice = (skuId: string | undefined) => {
      if (!skuId || skuId === this.p.id) {
        if (!this.p.priceMinorUnits && !this.p.price) {
          this.priceLoading.set(false);
        }
        return;
      }
      this.resolvedSkuId.set(skuId);
      this.catalog.getPrice(skuId).subscribe({
        next: price => {
          this.minimumQuantity.set(price.minimumQuantity);
          this.packMultiple.set(price.packMultiple);
          this.priceMinorUnits.set(price.priceMinorUnits);
          this.displayPrice.set(this.catalog.formatPrice(price.priceMinorUnits));
          this.priceLoading.set(false);
        },
        error: () => {
          this.priceMinorUnits.set(null);
          this.displayPrice.set('Contact for price');
          this.priceLoading.set(false);
        }
      });
    };

    if (this.p.skuId && this.p.skuId !== this.p.id && this.p.stockStatus) {
      loadPrice(this.p.skuId);
    } else if (!this.p?.id) {
      this.priceLoading.set(false);
    } else {
      this.catalog.getProduct(this.p.id).subscribe({
        next: product => {
          this.p = { ...this.p, stock: product?.stock ?? 0, stockStatus: product?.stockStatus ?? 'UNKNOWN' };
          if (product?.skuId) {
            this.resolvedSkuId.set(product.skuId);
            loadPrice(product.skuId);
          } else {
            this.priceLoading.set(false);
          }
        },
        error: () => this.priceLoading.set(false)
      });
    }
  }

  primaryImage(): string {
    return this.catalog.primaryImage(this.p);
  }
}
