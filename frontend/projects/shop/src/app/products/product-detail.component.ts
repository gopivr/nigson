import { WishlistButtonComponent,StockStatusComponent } from 'shared-ui';
import {toObservable, takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {switchMap, map, catchError, of} from 'rxjs';
import { Component, computed, HostListener, inject, OnInit, signal } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideArrowLeft, LucideChevronLeft, LucideChevronRight,
  LucideZoomIn, LucideZoomOut, LucideRotateCcw, LucideStar,
  LucideFileText, LucideShieldCheck, LucideTruck
} from '@lucide/angular';
import { CatalogService, ShopService, SessionService, ReviewService, QtyStepperComponent, relativeDate, AffiliateService, affiliateUrl, AnalyticsService, trackedProduct, PageMetaService } from 'shared-ui';
import { ProductCardComponent } from './product-card.component';

@Component({
  selector: 'app-product-detail',
  standalone: true,
  imports: [WishlistButtonComponent,StockStatusComponent,
    CommonModule, RouterLink, LucideArrowLeft, LucideChevronLeft,
    LucideChevronRight, LucideZoomIn, LucideZoomOut, LucideRotateCcw,
    LucideStar, LucideFileText, LucideTruck,
    QtyStepperComponent, ProductCardComponent, LucideShieldCheck
  ],
  styles: [':host .product-detail-info > p:nth-of-type(2) { display: none; }'],
  template: `
    <div class="min-h-screen bg-background" *ngIf="product()">
      <section class="container-page pt-6 sm:pt-10">
        <button (click)="goBack()" title="Back to products" aria-label="Back to products" class="inline-flex items-center gap-2 text-sm font-semibold text-ink hover:text-brand transition-colors">
          <svg lucideArrowLeft class="h-4 w-4"></svg> Back
        </button>
      </section>

      <section class="container-page pb-12 pt-5 sm:pb-16 sm:pt-6">
        <div class="grid min-w-0 gap-8 md:grid-cols-2 md:gap-10">
          
          <!-- Gallery -->
          <div>
            <div class="relative aspect-[4/3] max-h-[min(64vw,520px)] overflow-hidden rounded-2xl border border-hairline bg-surface-alt sm:aspect-square sm:max-h-none">
              <div class="absolute inset-0 flex items-center justify-center overflow-hidden">
                <img
                  [src]="gallery()[index()]"
                  [alt]="product()?.name"
                  class="max-h-full max-w-full object-contain transition-all duration-300"
                  [ngClass]="fading() ? 'opacity-0 translate-x-3' : 'opacity-100 translate-x-0'"
                  [style.transform]="'scale(' + zoom() + ')'"
                />
              </div>

              <button
                (click)="go(index() - 1)"
                title="Previous image"
                aria-label="Previous image"
                class="absolute left-3 top-1/2 -translate-y-1/2 grid h-10 w-10 place-items-center rounded-full bg-white/95 backdrop-blur border border-hairline hover:bg-brand hover:text-white transition-colors"
              >
                <svg lucideChevronLeft class="h-5 w-5"></svg>
              </button>
              <button
                (click)="go(index() + 1)"
                title="Next image"
                aria-label="Next image"
                class="absolute right-3 top-1/2 -translate-y-1/2 grid h-10 w-10 place-items-center rounded-full bg-white/95 backdrop-blur border border-hairline hover:bg-brand hover:text-white transition-colors"
              >
                <svg lucideChevronRight class="h-5 w-5"></svg>
              </button>

              <span class="absolute top-3 left-3 rounded-full bg-white/95 backdrop-blur border border-hairline px-3 py-1 text-[11px] font-semibold tabular-nums">
                {{ index() + 1 }} / {{ gallery().length }}
              </span>

              <div class="absolute bottom-3 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 rounded-full border border-hairline bg-white/95 px-1.5 py-1.5 shadow-lg backdrop-blur sm:gap-2 sm:px-2">
                <button (click)="setZoom(zoom() - 0.25)" title="Zoom out" aria-label="Zoom out" class="grid h-11 w-11 place-items-center rounded-full hover:bg-brand hover:text-white transition-colors">
                  <svg lucideZoomOut class="h-4 w-4"></svg>
                </button>
                <span class="min-w-[3rem] text-center text-xs font-semibold tabular-nums">{{ math.round(zoom() * 100) }}%</span>
                <button (click)="setZoom(zoom() + 0.25)" title="Zoom in" aria-label="Zoom in" class="grid h-11 w-11 place-items-center rounded-full hover:bg-brand hover:text-white transition-colors">
                  <svg lucideZoomIn class="h-4 w-4"></svg>
                </button>
                <span class="h-5 w-px bg-hairline mx-1"></span>
                <button (click)="setZoom(1)" title="Reset zoom" aria-label="Reset zoom" class="grid h-11 w-11 place-items-center rounded-full hover:bg-brand hover:text-white transition-colors">
                  <svg lucideRotateCcw class="h-4 w-4"></svg>
                </button>
              </div>
            </div>

            <!-- Thumbnails -->
            <div class="mt-3 flex gap-2 overflow-x-auto pb-1 sm:mt-4 sm:gap-3">
              <button
                *ngFor="let g of gallery(); let i = index"
                (click)="go(i)"
                [ngClass]="i === index() ? 'border-brand' : 'border-hairline hover:border-brand/50'"
                class="h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition-colors sm:h-20 sm:w-20"
              >
                <img [src]="g" alt="" class="h-full w-full object-cover" />
              </button>
            </div>
          </div>

          <!-- Info -->
          <div class="min-w-0 product-detail-info">
            <p class="text-[10px] font-semibold uppercase tracking-[0.22em] text-brand">{{ product()?.categoryName }}</p>
            <h1 class="mt-3 break-words text-2xl font-extrabold leading-tight tracking-[-0.02em] sm:text-3xl md:text-4xl">{{ product()?.name }}</h1>
            <p class="mt-2 text-xs uppercase tracking-widest text-muted-ink">SKU • {{ product()?.sku }}</p>

            <button *ngIf="totalReviews() > 0" class="mt-4 inline-flex min-h-[44px] items-center gap-3 rounded-full border border-hairline px-4 py-2 hover:border-brand transition-colors" (click)="scrollToReviews()">
              <svg lucideStar class="h-4 w-4 text-brand" [class.fill-brand]="totalReviews() > 0"></svg>
              <ng-container *ngIf="totalReviews() > 0; else noReviews">
                <span class="text-sm font-bold text-brand">{{ liveAverage() }} / 5</span>
                <span class="text-sm text-muted-foreground">{{ totalReviews() }} {{ totalReviews() === 1 ? 'Review' : 'Reviews' }}</span>
              </ng-container>
              <ng-template #noReviews><span class="text-sm text-muted-foreground">No reviews yet</span></ng-template>
            </button>

            <div class="mt-6">
              <p class="text-[11px] uppercase tracking-widest text-muted-foreground">{{ pricingSession.priceHeading(hasVariants() ? 'Starting from' : 'Price') }}</p>
              <div class="flex flex-wrap items-center gap-2">
                <p class="mt-1 text-3xl md:text-4xl font-bold text-[#D62828] leading-tight">{{ commercePriceMinor() !== null ? catalog.formatPrice(displayPrice()) : pricingSession.unpricedText() }}</p>
                <ui-stock-status class="shrink-0" [status]="product()?.stockStatus"></ui-stock-status>
              </div>
              <p class="mt-2 flex flex-wrap items-center gap-x-2 text-sm leading-relaxed text-ink/80">
                <svg lucideTruck class="h-4 w-4 text-brand" aria-hidden="true"></svg>
                <span>{{ product()?.nationwideShipping || 'Nationwide delivery from our Lagos hub' }}.</span>
                <a routerLink="/support/shipping" class="inline-flex min-h-[44px] items-center font-semibold text-brand underline-offset-2 hover:underline">Delivery times and fees</a>
              </p>
              <p *ngIf="commercePriceMinor() !== null && purchaseMinimum() > 1" class="mt-2 text-sm font-semibold">Minimum order: {{ purchaseMinimum() }} units<span *ngIf="purchasePack() > 1">; multiples of {{ purchasePack() }}</span>.</p>
              <p *ngIf="!pricingSession.isBusinessPartner()" class="mt-2 text-sm text-muted-foreground">{{ product()?.priceSubtitle || 'Wholesale pricing available for distributors.' }}</p>
              <p *ngIf="pricingSession.isBusinessPartner()" class="mt-2 text-sm text-muted-foreground">
                Business pricing for your approved {{ pricingSession.partnerLabel()?.toLowerCase() }} account.
                <a routerLink="/quote" class="font-semibold text-brand">{{ commercePriceMinor() === null ? 'Request a quote' : 'Need volume terms? Request a quote' }}</a>
              </p>
              <div *ngIf="pricingSession.isAffiliate() && product()?.id" class="mt-4 flex flex-wrap items-center gap-3">
                <button type="button" (click)="copyAffiliateLink()" [disabled]="affiliateCopying()" class="rounded-full border border-brand px-4 py-2 text-sm font-semibold text-brand disabled:opacity-50">{{ affiliateCopying() ? 'Creating link…' : 'Get affiliate link' }}</button>
                <span *ngIf="affiliateNotice()" role="status" class="text-sm text-muted-foreground">{{ affiliateNotice() }}</span>
              </div>
            </div>

            <p class="mt-6 text-base text-ink/80 leading-relaxed">{{ product()?.description }}</p>

            <ul *ngIf="featuresList().length" class="mt-6 space-y-2 text-sm text-ink/80">
              <li *ngFor="let feat of featuresList()" class="flex gap-3">
                <span class="text-brand">✓</span> {{ feat }}
              </li>
            </ul>

            <div class="mt-8 grid grid-cols-3 items-center gap-2 sm:flex sm:flex-row sm:gap-3">
              <ui-wishlist-button class="min-w-0 w-full sm:w-auto sm:shrink-0" [fullWidth]="true" [productId]="product()!.id" [skuId]="product()!.skuId"></ui-wishlist-button>
              <!-- Qty Stepper / Cart Control -->
              <div *ngIf="productWithPrice()" class="order-none min-w-0 w-full sm:min-w-[220px] sm:w-auto sm:flex-none">
                <ui-qty-stepper [compact]="true" [equalAction]="true" [product]="productWithPrice()" [image]="gallery()[0]"></ui-qty-stepper>
              </div>

              <a [routerLink]="['/quote']" [queryParams]="{ productId: product()!.id }" title="Request a quote" aria-label="Request a quote" class="order-none inline-flex min-h-[44px] min-w-0 w-full shrink items-center justify-center gap-1 rounded-full border border-ink px-2 py-3 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-white sm:w-auto sm:shrink-0 sm:gap-2 sm:px-6">
                <svg lucideFileText class="h-4 w-4"></svg>
                <span class="sm:hidden">Quote</span><span class="hidden sm:inline">Request quote</span>
              </a>
            </div>
          </div>
        </div>

        <!-- Horizontal Tab Navigation Section -->
        <div class="mt-16 border-t border-hairline pt-10">
          <div class="border-b border-hairline">
            <nav class="flex max-w-full gap-x-6 overflow-x-auto overscroll-contain md:gap-12" aria-label="Product detail tabs">
              <button
                *ngFor="let tab of tabs()"
                (click)="activeTab.set(tab)"
                [ngClass]="shownTab() === tab ? 'text-brand' : 'text-muted-ink hover:text-ink'"
                class="relative min-h-[44px] pb-3 text-sm sm:text-base md:text-lg font-bold transition-colors capitalize whitespace-nowrap"
              >
                {{ tab }}
                <span *ngIf="shownTab() === tab" class="absolute bottom-0 left-0 right-0 h-[3px] bg-brand rounded-full"></span>
              </button>
            </nav>
          </div>

          <!-- Tab Panels -->
          <div class="py-8">
            <div *ngIf="shownTab() === 'description'" class="space-y-4 max-w-4xl animate-fade-in text-ink/80 leading-relaxed">
              <p class="text-lg font-semibold text-ink">{{ product()?.name }} Overview</p>
              <!-- The short description already sits beside the price; the tab adds the long overview only. -->
              <p *ngIf="product()?.overview && product()?.overview !== product()?.description">{{ product()?.overview }}</p>
              
              <div *ngIf="highlightsList().length" class="mt-6 rounded-2xl bg-surface-alt p-6 border border-hairline">
                <p class="font-bold text-ink mb-3">Key Highlights:</p>
                <ul class="grid sm:grid-cols-2 gap-2 text-sm text-ink/80">
                  <li *ngFor="let h of highlightsList()" class="flex items-center gap-2">
                    <span class="text-brand font-bold">✓</span> {{ h }}
                  </li>
                </ul>
              </div>
            </div>

            <div *ngIf="shownTab() === 'specifications'" class="max-w-3xl animate-fade-in">
              <div class="rounded-2xl border border-hairline overflow-hidden bg-white">
                <table class="w-full text-left text-sm">
                  <tbody class="divide-y divide-hairline">
                    <tr>
                      <td class="break-words px-3 py-3 font-bold text-ink sm:px-6 sm:py-4">Category</td>
                      <td class="break-words px-3 py-3 text-ink/80 sm:px-6 sm:py-4">{{ product()?.categoryName }}</td>
                    </tr>
                    <tr class="bg-surface-alt/50" *ngIf="specValue('warranty')">
                      <td class="px-6 py-4 font-bold text-ink">Warranty</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('warranty') }}</td>
                    </tr>
                    <tr *ngIf="specValue('build_material') || specValue('buildMaterial')">
                      <td class="px-6 py-4 font-bold text-ink">Build Material</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('build_material') || specValue('buildMaterial') }}</td>
                    </tr>
                    <tr class="bg-surface-alt/50" *ngIf="specValue('connectors')">
                      <td class="px-6 py-4 font-bold text-ink">Connectors</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('connectors') }}</td>
                    </tr>
                    <tr *ngIf="specValue('power_rating') || specValue('powerRating')">
                      <td class="px-6 py-4 font-bold text-ink">Power Rating</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('power_rating') || specValue('powerRating') }}</td>
                    </tr>
                    <tr class="bg-surface-alt/50" *ngIf="specValue('compatibility')">
                      <td class="px-6 py-4 font-bold text-ink">Compatibility</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('compatibility') }}</td>
                    </tr>
                    <tr *ngIf="specValue('certification')">
                      <td class="px-6 py-4 font-bold text-ink">Certification</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('certification') }}</td>
                    </tr>
                    <tr class="bg-surface-alt/50" *ngIf="specValue('importer')">
                      <td class="px-6 py-4 font-bold text-ink">Importer & Distributor</td>
                      <td class="px-6 py-4 text-ink/80">{{ specValue('importer') }}</td>
                    </tr>
                    <tr *ngFor="let s of extraSpecs(); let even = even" [class.bg-surface-alt]="even">
                      <td class="px-6 py-4 font-bold text-ink">{{ s.key }}</td>
                      <td class="px-6 py-4 text-ink/80">{{ s.value }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div *ngIf="shownTab() === 'packaging'" class="max-w-3xl animate-fade-in space-y-4 text-ink/80">
              <p class="text-base font-semibold text-ink">Packaging & Shipping Details</p>
              <div class="grid sm:grid-cols-2 gap-4">
                <div class="rounded-2xl border border-hairline p-5 bg-white">
                  <p class="text-xs uppercase font-bold text-brand tracking-widest">Retail Box Contents</p>
                  <ul class="mt-3 space-y-1.5 text-sm">
                    <li *ngFor="let item of packagingContentsList()">• {{ item }}</li>
                  </ul>
                </div>
                <div class="rounded-2xl border border-hairline p-5 bg-white">
                  <p class="text-xs uppercase font-bold text-brand tracking-widest">Master Carton Specs</p>
                  <ul class="mt-3 space-y-1.5 text-sm">
                    <li *ngFor="let spec of cartonSpecsList()">• {{ spec }}</li>
                  </ul>
                </div>
              </div>
            </div>

            <div *ngIf="shownTab() === 'availability'" class="max-w-3xl animate-fade-in space-y-4 text-ink/80">
              <p class="text-base font-semibold text-ink">Stock & Distribution Availability</p>
              <div class="rounded-2xl border border-hairline p-6 bg-white space-y-3">
                <div class="flex items-center justify-between border-b border-hairline pb-3">
                  <span class="text-sm font-bold text-ink">Central Lagos Warehouse Status</span>
                  <span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 text-emerald-700 px-3 py-1 text-xs font-bold">
                    <span class="h-2 w-2 rounded-full bg-emerald-600 animate-pulse"></span>
                    {{ product()?.warehouseStatus || 'In Stock & Ready to Ship' }}
                  </span>
                </div>
                <div *ngIf="product()?.dispatchTurnaround" class="flex items-center justify-between gap-4 border-b border-hairline pb-3">
                  <span class="text-sm font-bold text-ink">Dispatch</span>
                  <span class="text-right text-sm text-ink/80 font-medium">{{ product()?.dispatchTurnaround }}</span>
                </div>
                <div class="flex items-center justify-between gap-4 border-b border-hairline pb-3">
                  <span class="text-sm font-bold text-ink">Delivery</span>
                  <span class="text-right text-sm text-ink/80 font-medium">{{ product()?.nationwideShipping || 'Nationwide from our Lagos hub' }} · <a routerLink="/support/shipping" class="font-semibold text-brand">times and fees</a></span>
                </div>
                <div *ngIf="pricingSession.isBusinessPartner() && product()?.minWholesaleOrder" class="flex items-center justify-between gap-4 pt-1">
                  <span class="text-sm font-bold text-ink">Minimum wholesale order</span>
                  <span class="text-sm text-brand font-bold">{{ product()?.minWholesaleOrder }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Compact mobile purchase bar shown after the main purchase controls leave view. -->
      <div *ngIf="productWithPrice() && showStickyPurchase()" class="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-white/95 px-3 py-2 shadow-[0_-10px_30px_-18px_rgba(0,0,0,0.35)] backdrop-blur sm:hidden" style="padding-bottom: calc(0.5rem + env(safe-area-inset-bottom));">
        <div class="mx-auto flex max-w-lg items-center gap-2">
          <div class="min-w-0 flex-1">
            <p class="truncate text-[10px] font-semibold uppercase tracking-wider text-muted-ink">{{ product()?.name }}</p>
            <p class="truncate text-sm font-extrabold text-[#D62828]">{{ catalog.formatPrice(displayPrice()) }}</p>
          </div>
          <ui-qty-stepper [compact]="true" [product]="productWithPrice()!" [image]="gallery()[0]"></ui-qty-stepper>
        </div>
      </div>

      <!-- Recommended products -->
      <section class="border-t border-hairline bg-surface-alt/40 py-14">
        <div class="container-page">
          <div class="flex flex-wrap items-end justify-between gap-4">
            <h2 class="text-2xl font-extrabold tracking-[-0.02em]">Recommended Products</h2>
            <a routerLink="/products" class="text-sm font-semibold text-ink hover:text-brand transition-colors">
              View all
            </a>
          </div>
          <div class="mt-6 sm:mt-8 grid gap-3 sm:gap-6 grid-cols-2 lg:grid-cols-4">
            <app-product-card *ngFor="let r of recommended()" [p]="r" [compact]="true"></app-product-card>
          </div>
        </div>
      </section>

      <!-- Reviews -->
      <section *ngIf="totalReviews() > 0" #reviewsRef id="reviews" class="border-t border-hairline bg-white py-14">
        <div class="container-page">
          <div class="flex flex-wrap items-end justify-between gap-4">
            <h2 class="text-2xl font-extrabold tracking-[-0.02em]">Reviews</h2>
            <div class="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface-alt px-4 py-2 text-xs font-semibold text-muted-ink">
              <svg lucideShieldCheck class="h-4 w-4 text-brand"></svg>
              Verified Buyer Reviews
            </div>
          </div>

          <div class="mt-6 grid gap-8 md:grid-cols-[220px_1fr]">
            <div class="rounded-2xl border border-hairline bg-white p-6 text-center h-fit">
              <ng-container *ngIf="totalReviews() > 0; else noReviewsSummary">
                <p class="text-4xl font-extrabold text-[#D62828]">{{ liveAverage() }}</p>
                <p class="text-xs text-muted-foreground">out of 5</p>
                <div class="mt-2 flex justify-center">
                  <ng-container *ngFor="let i of [1,2,3,4,5]">
                    <svg lucideStar [class]="'h-4 w-4 transition-colors ' + (i <= liveAverage() ? 'fill-brand text-brand' : 'text-hairline')" [style.fill]="i <= liveAverage() ? 'currentColor' : 'none'"></svg>
                  </ng-container>
                </div>
                <p class="mt-2 text-sm font-semibold">{{ totalReviews() }} {{ totalReviews() === 1 ? 'Review' : 'Reviews' }}</p>
              </ng-container>
              <ng-template #noReviewsSummary>
                <svg lucideStar class="mx-auto h-8 w-8 text-hairline"></svg>
                <p class="mt-3 text-sm font-semibold text-muted-ink">No reviews yet</p>
                <p class="mt-1 text-xs text-muted-foreground">Be the first to review this product.</p>
              </ng-template>
            </div>

            <div class="space-y-2">
              <ng-container *ngFor="let s of [5, 4, 3, 2, 1]">
                <div class="flex items-center gap-3">
                  <span class="w-10 text-xs font-semibold tabular-nums">{{ s }} ★</span>
                  <div class="h-2 flex-1 rounded-full bg-hairline/60 overflow-hidden">
                    <div class="h-full rounded-full bg-brand transition-all duration-700" [style.width.%]="breakdownPercent(s)"></div>
                  </div>
                  <span class="w-10 text-right text-xs text-muted-foreground tabular-nums">{{ breakdownPercent(s) }}%</span>
                </div>
              </ng-container>
            </div>
          </div>

          <ul class="mt-8 space-y-4">
            <li *ngFor="let r of reviews()" class="rounded-2xl border border-hairline bg-white p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-3">
                  <span class="grid h-9 w-9 place-items-center rounded-full bg-brand/10 text-brand text-xs font-extrabold">
                    {{ (r.displayName || r.name || 'U').slice(0, 1).toUpperCase() }}
                  </span>
                  <div>
                    <p class="text-sm font-bold">{{ r.displayName || r.name || 'Verified Customer' }}</p>
                    <div class="flex gap-0.5">
                      <ng-container *ngFor="let i of [1,2,3,4,5]">
                        <svg lucideStar [class]="'h-3 w-3 ' + (i <= (r.rating ?? 0) ? 'fill-brand text-brand' : 'text-hairline')" [style.fill]="i <= (r.rating ?? 0) ? 'currentColor' : 'none'"></svg>
                      </ng-container>
                    </div>
                  </div>
                </div>
                <span class="text-xs text-muted-foreground">{{ relativeDate(r.publishedAt || r.date) }}</span>
              </div>
              <p *ngIf="r.title" class="mt-3 text-sm font-bold text-ink">{{ r.title }}</p>
              <p [ngClass]="r.title ? 'mt-1' : 'mt-3'" class="text-sm text-ink/80 leading-relaxed">{{ r.body || r.text }}</p>
            </li>
          </ul>
        </div>
      </section>


    </div>
    
    <div class="min-h-[50vh] flex items-center justify-center" *ngIf="!product()">
      <div *ngIf="!productLoading()" class="mx-auto max-w-md px-4 py-16 text-center">
        <h1 class="text-2xl font-extrabold">We couldn't find that product</h1>
        <p class="mt-2 text-sm text-muted-ink">It may have been removed or the link is out of date.</p>
        <form class="mt-6 flex gap-2" (submit)="$event.preventDefault(); searchCatalogue(q.value)">
          <input #q type="search" name="q" placeholder="Search products" aria-label="Search products" class="min-h-[44px] flex-1 rounded-full border border-hairline px-4 text-sm focus:border-brand focus:outline-none" />
          <button type="submit" class="min-h-[44px] rounded-full bg-brand px-5 text-sm font-semibold text-white">Search</button>
        </form>
        <a routerLink="/products" class="mt-4 inline-flex min-h-[44px] items-center text-sm font-semibold text-brand">Browse all products</a>
      </div>
    </div>
  `
})
export class ProductDetailComponent implements OnInit {
  route = inject(ActivatedRoute);
  location = inject(Location);
  private readonly router = inject(Router);
  private readonly pageMeta = inject(PageMetaService);
  catalog = inject(CatalogService);
  private analytics = inject(AnalyticsService, { optional: true });
  shop = inject(ShopService);
  reviewSvc = inject(ReviewService);

  math = Math;

  /** Current product loaded from GET /api/v1/catalogue/products/:id (TASK-21) */
  readonly product = signal<import('shared-ui').Product | null>(null);
  readonly productLoading = signal(true);
  readonly showStickyPurchase = signal(false);

  /** Recommendations from GET /api/v1/catalogue/products/:id/recommendations (TASK-22) */
  readonly recommended = signal<import('shared-ui').Product[]>([]);

  primaryImg = computed((): string => {
    const p = this.product();
    return p ? this.catalog.primaryImage(p) : '';
  });

  gallery = computed((): string[] => {
    const p = this.product();
    if (!p) return [];
    const imgs = (p.images ?? []).filter(img => !!img && img.trim().length > 0);
    if (imgs.length > 0) return imgs;
    const fallback = this.catalog.imageFor(p.categoryName ?? '');
    return [fallback];
  });

  reviews = computed(() => this.reviewSvc.reviews() as any[]);

  rating = computed(() => {
    return this.reviewSvc.computeRating(this.reviews());
  });

  readonly commercePriceMinor = signal<number | null>(null);
  displayPrice = computed(() => this.commercePriceMinor() ?? 0);

  featuresList = computed((): string[] => {
    const p = this.product();
    if (!p) return [];
    if (Array.isArray(p.features)) return p.features.filter(f => !!f);
    if (typeof p.features === 'string' && p.features.trim()) {
      return p.features.split('\n').map(s => s.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean);
    }
    // No invented defaults: warranty and delivery wording come from the product's own data.
    return [];
  });

  highlightsList = computed((): string[] => {
    const p = this.product();
    if (!p) return [];
    const features = new Set(this.featuresList().map(f => f.toLowerCase()));
    const list = Array.isArray(p.highlights) ? p.highlights.filter(h => !!h)
      : typeof p.highlights === 'string' && p.highlights.trim() ? p.highlights.split('\n').map(s => s.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean)
      : [];
    // Bullets already listed beside the price are not repeated in the tab.
    return list.filter(h => !features.has(h.toLowerCase()));
  });

  packagingContentsList = computed((): string[] => {
    const p = this.product();
    if (!p) return [];
    if (Array.isArray(p.packaging)) return p.packaging.filter(c => !!c);
    if (typeof p.packaging === 'string' && p.packaging.trim()) {
      return p.packaging.split('\n').map(s => s.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean);
    }
    return [
      `1x ${p.name || 'Product'} unit`,
      '1x User Manual & Setup Guide',
      '1x Nigson Warranty Card'
    ];
  });

  cartonSpecsList = computed((): string[] => {
    const p = this.product();
    if (!p) return [];
    if (Array.isArray(p.cartonSpecs)) return p.cartonSpecs.filter(c => !!c);
    if (typeof p.cartonSpecs === 'string' && p.cartonSpecs.trim()) {
      return p.cartonSpecs.split('\n').map(s => s.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean);
    }
    return [
      'Carton Quantity: 40 Units / Box',
      'Gross Weight: ~ 0.45 kg per unit box',
      'Barcode: Individually Labelled for Resale'
    ];
  });

  specValue(key: string): string {
    const p = this.product();
    if (!p) return '';
    const rawVal = p.specifications ? p.specifications[key] : undefined;
    const val = rawVal !== undefined ? rawVal : (p as any)[key];
    if (val == null) return '';
    if (Array.isArray(val)) return val.join(', ');
    return String(val);
  }

  extraSpecs = computed((): Array<{ key: string, value: string }> => {
    const p = this.product();
    if (!p?.specifications) return [];
    const known = new Set([
      'warranty', 'connectors', 'power_rating', 'powerRating',
      'compatibility', 'build_material', 'buildMaterial',
      'certification', 'importer', 'packaging', 'carton_specs', 'cartonSpecs',
      'warehouse_status', 'warehouseStatus', 'dispatch_turnaround', 'dispatchTurnaround',
      'nationwide_shipping', 'nationwideShipping', 'min_wholesale_order', 'minWholesaleOrder',
      'features', 'overview', 'highlights', 'price_subtitle', 'priceSubtitle',
      'starting_price', 'wholesale_rate', 'distributor_rate'
    ]);
    const list: Array<{ key: string, value: string }> = [];
    for (const [k, v] of Object.entries(p.specifications)) {
      if (!known.has(k) && v != null && String(v).trim()) {
        const title = k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        const displayVal = Array.isArray(v) ? v.join(', ') : String(v);
        list.push({ key: title, value: displayVal });
      }
    }
    return list;
  });

  purchaseMinimum = signal(1);
  purchasePack = signal(1);
  productWithPrice = computed(() => {
    const p = this.product();
    if (!p || this.commercePriceMinor() === null) return null;
    const minor = this.displayPrice();
    return {
      ...p,
      minimumQuantity: this.purchaseMinimum(),
      packMultiple: this.purchasePack(),
      priceMinorUnits: minor,
      price: minor / 100
    };
  });

  liveAverage = computed((): number => {
    return this.rating().average;
  });

  totalReviews = computed((): number => {
    return this.rating().count;
  });

  breakdownPercent(star: number): number {
    const summary = this.rating();
    if (!summary?.count) return 0;
    const count = summary.breakdown?.[star as 1 | 2 | 3 | 4 | 5] ?? 0;
    return Math.round((count / summary.count) * 100);
  }


  activeTab = signal<'description' | 'specifications' | 'packaging' | 'availability'>('description');
  /** The description tab appears only when it adds something beyond the summary beside the price. */
  readonly hasLongDescription = computed(() => { const p = this.product(); return !!(p?.overview && p.overview !== p.description) || this.highlightsList().length > 0; });
  readonly tabs = computed(() => (['description', 'specifications', 'packaging', 'availability'] as const).filter(t => t !== 'description' || this.hasLongDescription()));
  readonly shownTab = computed(() => this.tabs().includes(this.activeTab() as any) ? this.activeTab() : this.tabs()[0]);


  relativeDate = relativeDate;

  qtyInCart = computed((): number => {
    const p = this.product();
    if (!p) return 0;
    return this.shop.cart().find(c => c.sku === p.sku || (c as any).skuId === p.skuId)?.qty ?? 0;
  });

  readonly pricingSession = inject(SessionService);
  private readonly affiliateLinks = inject(AffiliateService);
  readonly affiliateCopying = signal(false);
  readonly affiliateNotice = signal('');
  /** Approved affiliates create (or reuse) their referral link for this product and copy it. */
  copyAffiliateLink(): void {
    const id = this.product()?.id;
    if (!id || this.affiliateCopying()) return;
    this.affiliateCopying.set(true);
    this.affiliateNotice.set('');
    this.affiliateLinks.link(id).subscribe({
      next: async link => {
        let url = '';
        try { url = affiliateUrl(link.path); await navigator.clipboard.writeText(url); this.affiliateNotice.set('Referral link copied.'); }
        catch { this.affiliateNotice.set(url ? 'Your referral link: ' + url : 'The referral link could not be created.'); }
        finally { this.affiliateCopying.set(false); }
      },
      error: () => { this.affiliateNotice.set('The referral link could not be created. Try again from your affiliate dashboard.'); this.affiliateCopying.set(false); }
    });
  }
  private readonly priceQuery = computed(() => ({ customer: this.pricingSession.userId(), authenticated: this.pricingSession.authenticated(), skuId: this.product()?.skuId, quantity: Math.max(1, this.qtyInCart()) }));
  constructor() {
    toObservable(this.priceQuery).pipe(
      switchMap(query => query.skuId ? this.catalog.getPrice(query.skuId, query.quantity).pipe(map(price => {this.purchaseMinimum.set(price.minimumQuantity);this.purchasePack.set(price.packMultiple);return price.priceMinorUnits;}), catchError(() => of(null))) : of(null)),
      takeUntilDestroyed()
    ).subscribe(price => this.commercePriceMinor.set(price));
  }

  zoom = signal(1);
  index = signal(0);
  fading = signal(false);

  ngOnInit() {
    this.route.paramMap.subscribe(params => {
      // TASK-21: route param is 'id' (UUID). Fall back to 'sku' for backward compat.
      const id = params.get('id') || params.get('sku') || '';
      this.index.set(0);
      this.zoom.set(1);
      window.scrollTo({ top: 0 });
      if (id) {
        this.productLoading.set(true);
        this.product.set(null);
        this.catalog.getProduct(id).subscribe({
          next: p => {
            this.product.set(p);
            this.commercePriceMinor.set(null);

            this.productLoading.set(false);
            if (p) this.pageMeta.set(p.name, p.description); else { this.pageMeta.set('Product not found'); this.pageMeta.noIndex(); }
            if (p) this.reviewSvc.getProductReviews(p.id).subscribe();
            if (p) this.analytics?.viewItem(trackedProduct(p, 1));
          },
          error: () => { this.productLoading.set(false); this.pageMeta.set('Product not found'); this.pageMeta.noIndex(); }
        });
        // TASK-22: real recommendations
        this.catalog.getRecommended(id).subscribe(recs => this.recommended.set(recs));
      }
    });
  }

  goBack() { this.location.back(); }

  searchCatalogue(q: string) { const term = q.trim(); this.router.navigate(['/products'], { queryParams: term ? { q: term } : {} }); }

  /** "Starting from" only makes sense when the shopper can choose between SKUs. */
  hasVariants(): boolean { return (this.product()?.quoteSkus?.length ?? 0) > 1; }

  @HostListener('window:scroll')
  onWindowScroll() {
    this.showStickyPurchase.set(typeof window !== 'undefined' && window.innerWidth < 640 && window.scrollY > 560);
  }

  setZoom(val: number) { this.zoom.set(Math.max(0.5, Math.min(3, val))); }

  go(next: number) {
    this.fading.set(true);
    setTimeout(() => {
      const len = this.gallery().length;
      this.index.set((next + len) % len);
      this.zoom.set(1);
      this.fading.set(false);
    }, 140);
  }

  scrollToReviews() {
    document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  addToCart() {
    const p = this.product();
    const quantity=Math.ceil(this.purchaseMinimum()/this.purchasePack())*this.purchasePack();
    if (!p || !this.productWithPrice() || (p.stock??0)<quantity) return;
    this.shop.addToCart({
      sku: p.sku,
      skuId: p.skuId || p.id,
      stock:p.stock,
      stockStatus:p.stockStatus,
      name: p.name,
      category: p.categoryName ?? '',
      price: (p.priceMinorUnits ?? 0) / 100,
      image: this.primaryImg()
    } as any,quantity);
  }
}

