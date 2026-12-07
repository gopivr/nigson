import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router, ActivatedRoute } from '@angular/router';
import { forkJoin, of, catchError } from 'rxjs';
import { AnalyticsService, CatalogService, CmsService, PageHeaderComponent, Product, QuoteService, ShopService } from 'shared-ui';
import { LucideCheckCircle2 } from '@lucide/angular';

interface QuoteSkuOption {
  id: string;
  code: string;
  variantName?: string;
}

@Component({
  selector: 'app-quote',
  standalone: true,
  imports: [CommonModule, FormsModule, PageHeaderComponent, LucideCheckCircle2],
  template: `
    <div class="bg-surface min-h-screen">
      <ng-container *ngIf="hero().visible">
        <lib-page-header [eyebrow]="hero().t('eyebrow')" [title]="hero().t('heading')" [subtitle]="hero().t('body')"></lib-page-header>
      </ng-container>

      <section *ngIf="requestForm().visible" class="container-page py-8 md:py-12 max-w-3xl">
        <form (submit)="onSubmit($event)" class="rounded-2xl border border-border bg-background p-8 shadow-elegant space-y-5">
          <ng-container *ngIf="submitted(); else formFields">
            <div class="text-center py-10">
              <svg lucideCheckCircle2 class="mx-auto h-14 w-14 text-brand"></svg>
              <h3 class="mt-4 text-2xl font-semibold">{{ requestForm().t('successHeading') }}</h3>
              <p class="mt-2 text-muted-foreground">{{ requestForm().t('successBody') }}</p>
            </div>
          </ng-container>

          <ng-template #formFields>
            <div *ngIf="error()" class="rounded-lg bg-red-50 p-4 text-sm text-red-600 border border-red-200">
              {{ error() }}
            </div>

            <p *ngIf="loadingOptions()" class="text-sm text-muted-foreground">{{ requestForm().t('loadingText') }}</p>

            <div>
              <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('productLabel') }} <span class="text-brand">*</span></label>
              <select required [(ngModel)]="f.productId" (ngModelChange)="onProductChanged($event)" name="productId" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm">
                <option value="" disabled>{{ requestForm().t('productPlaceholder') }}</option>
                <option *ngFor="let product of products()" [value]="product.id">{{ product.name }}</option>
              </select>
            </div>

            <div *ngIf="skuOptions().length > 1">
              <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('variantLabel') }} <span class="text-brand">*</span></label>
              <select required [(ngModel)]="f.skuId" name="skuId" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm">
                <option *ngFor="let sku of skuOptions()" [value]="sku.id">{{ sku.variantName || sku.code }}</option>
              </select>
            </div>
            <p *ngIf="selectedProduct() && skuOptions().length === 0 && !f.skuId" class="text-sm text-amber-700">
              {{ requestForm().t('noVariantsText') }}
            </p>

            <div class="grid gap-5 md:grid-cols-2">
              <div>
                <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('nameLabel') }} <span class="text-brand">*</span></label>
                <input type="text" required maxlength="160" [(ngModel)]="f.name" name="name" [placeholder]="requestForm().t('namePlaceholder')" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('phoneLabel') }}</label>
                <input type="tel" maxlength="32" [(ngModel)]="f.phone" name="phone" [placeholder]="requestForm().t('phonePlaceholder')" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
              </div>
              <div class="md:col-span-2">
                <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('emailLabel') }} <span class="text-brand">*</span></label>
                <input type="email" required maxlength="254" [(ngModel)]="f.email" name="email" [placeholder]="requestForm().t('emailPlaceholder')" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
              </div>
            </div>

            <div>
              <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('quantityLabel') }} <span class="text-brand">*</span></label>
              <input type="number" min="0.001" step="0.001" required [(ngModel)]="f.quantity" name="quantity" [placeholder]="requestForm().t('quantityPlaceholder')" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
            </div>

            <div>
              <label class="block text-sm font-medium mb-1.5">{{ requestForm().t('messageLabel') }} <span class="text-brand">*</span></label>
              <textarea rows="5" required maxlength="10000" [(ngModel)]="f.message" name="message" [placeholder]="requestForm().t('messagePlaceholder')" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand"></textarea>
            </div>

            <button
              type="submit"
              [disabled]="quoteSvc.submitting() || loadingOptions() || products().length === 0"
              class="w-full rounded-full bg-brand text-brand-foreground py-3 text-sm font-semibold hover:bg-brand-deep transition-colors disabled:opacity-50"
            >
              {{ quoteSvc.submitting() ? requestForm().t('submittingLabel') : requestForm().t('submitLabel') }}
            </button>
            <p *ngIf="!shop.user()" class="text-center text-xs text-muted-foreground">{{ requestForm().t('signInMessage') }}</p>
          </ng-template>
        </form>
      </section>
    </div>
  `
})
export class QuoteComponent implements OnInit {
  private readonly uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  private http = inject(HttpClient);
  private catalog = inject(CatalogService);
  private cms = inject(CmsService);
  shop = inject(ShopService);
  quoteSvc = inject(QuoteService);
  private analytics = inject(AnalyticsService, { optional: true });
  router = inject(Router);
  route = inject(ActivatedRoute);
  page = this.cms.getPageSections('quote');
  hero = () => this.page.get('hero');
  requestForm = () => this.page.get('requestForm');

  products = signal<Product[]>([]);
  skuOptions = signal<QuoteSkuOption[]>([]);
  selectedProduct = signal<Product | null>(null);
  marketId = signal<string | null>(null);
  loadingOptions = signal(true);
  submitted = signal(false);
  error = signal<string | null>(null);

  f = {
    productId: '',
    skuId: '',
    name: '',
    phone: '',
    email: '',
    quantity: '1',
    message: ''
  };

  ngOnInit(): void {
    const requestedProductId = this.route.snapshot.queryParamMap.get('productId');
    const user = this.shop.user();
    if (user) {
      if (!this.f.name && user.fullName) this.f.name = user.fullName;
      if (!this.f.email && user.email) this.f.email = user.email;
      if (!this.f.phone && user.phone) this.f.phone = user.phone;
    }

    forkJoin({
      markets: this.http.get<Array<{ id: string; code: string }>>('/api/v1/markets').pipe(catchError(() => of([] as Array<{ id: string; code: string }>))),
      products: this.catalog.loadProducts({ page: 0, size: 100 }).pipe(catchError(() => of({ content: [] as Product[] } as any)))
    }).subscribe({
      next: ({ markets, products }: { markets: Array<{ id: string; code: string }>; products: any }) => {
        const nigeriaMarket = markets.find(market => market.code === 'NG');
        this.marketId.set(nigeriaMarket?.id ?? null);
        if (!nigeriaMarket) this.error.set(this.requestForm().t('noMarketError'));
        this.products.set(((products?.content as Product[]) || []).filter((product: Product) => product.publicationStatus === 'PUBLISHED'));
        if (this.products().length === 0) this.error.set(this.requestForm().t('noProductsError'));
        if (requestedProductId && this.products().some(product => product.id === requestedProductId)) {
          this.f.productId = requestedProductId;
          this.onProductChanged(requestedProductId);
        }
        this.loadingOptions.set(false);
      },
      error: () => {
        this.error.set(this.requestForm().t('loadProductsError'));
        this.loadingOptions.set(false);
      }
    });
  }

  onProductChanged(productId: string): void {
    this.error.set(null);
    this.selectedProduct.set(null);
    this.skuOptions.set([]);
    this.f.skuId = '';
    if (!productId) return;

    this.catalog.getProduct(productId).subscribe({
      next: product => {
        const options = product.quoteSkus ?? [];
        this.selectedProduct.set(product);
        this.skuOptions.set(options);
        if (options.length === 1) {
          this.f.skuId = options[0].id;
        } else if (options.length === 0) {
          // A product UUID is not a SKU UUID. Only use an authoritative SKU.
          this.f.skuId = product.skuId && this.uuidPattern.test(product.skuId) ? product.skuId : '';
        }
      },
      error: () => this.error.set(this.requestForm().t('loadVariantsError'))
    });
  }

  /** A clear next step for each problem code instead of the raw HTTP status text. */
  submitFailure(err: any): string {
    const code = err?.error?.code;
    const status = err?.status;
    if (code === 'FEATURE_DISABLED') return 'Quote requests are not available right now. Please contact our sales team directly.';
    if (code === 'AUTH_REQUIRED' || status === 401) return 'Please sign in to your customer account, then send the request again.';
    if (code === 'RATE_LIMITED' || status === 429) return 'Too many requests in a short time. Wait a minute and try again.';
    if (code === 'QUOTE_RULE_VIOLATION') return 'This product variant or quantity cannot be quoted for your market. Check the variant and quantity.';
    if (code === 'VALIDATION_ERROR' || status === 400) return 'Check your name, email, phone and quantity, then try again.';
    if (code === 'PROVIDER_UNAVAILABLE' || status === 503) return 'We could not check the catalogue just now. Please try again shortly.';
    if (err instanceof Error && err.message) return err.message;
    return this.requestForm().t('submitError');
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    this.error.set(null);

    if (!this.f.name?.trim() || !this.f.email?.trim()) {
      this.error.set(this.requestForm().t('invalidSelectionError'));
      return;
    }

    const product = this.selectedProduct();
    const skuId = this.f.skuId || product?.skuId;
    if (!product || !skuId || !this.f.quantity || Number(this.f.quantity) <= 0) {
      this.error.set(this.requestForm().t('invalidSelectionError'));
      return;
    }

    const marketId = this.marketId();
    if (!marketId || !this.uuidPattern.test(marketId)) {
      this.error.set(this.requestForm().t('noMarketError'));
      return;
    }
    if (!this.uuidPattern.test(skuId)) {
      this.error.set(this.requestForm().t('invalidSelectionError'));
      return;
    }
    const quantity = String(this.f.quantity).trim();
    if (!/^[0-9]+(?:\.[0-9]{1,3})?$/.test(quantity) || Number(quantity) <= 0) {
      this.error.set(this.requestForm().t('invalidSelectionError'));
      return;
    }

    const selectedOption = this.skuOptions().find(o => o.id === skuId);
    const skuCode = selectedOption?.code || product.sku || skuId;

    this.quoteSvc.submitQuote({
      marketId,
      products: [{ skuId, quantity }],
      subject: `${this.requestForm().t('subjectPrefix')} - ${product.name}`,
      message: this.f.message.trim() || 'Please provide your best wholesale price and delivery timeline.',
      productName: product.name,
      skuCode: skuCode,
      contact: {
        name: this.f.name.trim(),
        email: this.f.email.trim(),
        phone: this.f.phone?.trim() || undefined
      }
    }).subscribe({
      next: () => {
        this.submitted.set(true);
        this.analytics?.generateLead('quote');
        const destination = this.shop.user() ? '/account/quotes' : '/shop';
        setTimeout(() => this.router.navigate([destination]), 1500);
      },
      error: (err) => this.error.set(this.submitFailure(err))
    });
  }
}
