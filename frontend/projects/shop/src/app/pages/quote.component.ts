import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router, ActivatedRoute } from '@angular/router';
import { forkJoin, of, catchError } from 'rxjs';
import { CatalogService, PageHeaderComponent, Product, QuoteService, ShopService } from 'shared-ui';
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
      <lib-page-header
        eyebrow="Get pricing"
        title="Request a quote."
        subtitle="Choose a catalogue product and quantity. Our team will follow up with wholesale pricing."
      ></lib-page-header>

      <section class="container-page py-8 md:py-12 max-w-3xl">
        <form (submit)="onSubmit($event)" class="rounded-2xl border border-border bg-background p-8 shadow-elegant space-y-5">
          <ng-container *ngIf="submitted(); else formFields">
            <div class="text-center py-10">
              <svg lucideCheckCircle2 class="mx-auto h-14 w-14 text-brand"></svg>
              <h3 class="mt-4 text-2xl font-semibold">Quote request sent</h3>
              <p class="mt-2 text-muted-foreground">Redirecting you to your quote requests...</p>
            </div>
          </ng-container>

          <ng-template #formFields>
            <div *ngIf="error()" class="rounded-lg bg-red-50 p-4 text-sm text-red-600 border border-red-200">
              {{ error() }}
            </div>

            <p *ngIf="loadingOptions()" class="text-sm text-muted-foreground">Loading available products...</p>

            <div>
              <label class="block text-sm font-medium mb-1.5">Product <span class="text-brand">*</span></label>
              <select required [(ngModel)]="f.productId" (ngModelChange)="onProductChanged($event)" name="productId" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm">
                <option value="" disabled>Select a catalogue product</option>
                <option *ngFor="let product of products()" [value]="product.id">{{ product.name }}</option>
              </select>
            </div>

            <div *ngIf="skuOptions().length > 1">
              <label class="block text-sm font-medium mb-1.5">Variant <span class="text-brand">*</span></label>
              <select required [(ngModel)]="f.skuId" name="skuId" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm">
                <option *ngFor="let sku of skuOptions()" [value]="sku.id">{{ sku.variantName || sku.code }}</option>
              </select>
            </div>
            <p *ngIf="selectedProduct() && skuOptions().length === 0 && !f.skuId" class="text-sm text-amber-700">
              This product has no currently available quoteable variants. Select another product.
            </p>

            <div class="grid gap-5 md:grid-cols-2">
              <div>
                <label class="block text-sm font-medium mb-1.5">Name <span class="text-brand">*</span></label>
                <input type="text" required maxlength="160" [(ngModel)]="f.name" name="name" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1.5">Phone</label>
                <input type="tel" maxlength="32" [(ngModel)]="f.phone" name="phone" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
              </div>
              <div class="md:col-span-2">
                <label class="block text-sm font-medium mb-1.5">Email <span class="text-brand">*</span></label>
                <input type="email" required maxlength="254" [(ngModel)]="f.email" name="email" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
              </div>
            </div>

            <div>
              <label class="block text-sm font-medium mb-1.5">Quantity <span class="text-brand">*</span></label>
              <input type="number" min="0.001" step="0.001" required [(ngModel)]="f.quantity" name="quantity" class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand" />
            </div>

            <div>
              <label class="block text-sm font-medium mb-1.5">Specifications or message <span class="text-brand">*</span></label>
              <textarea rows="5" required maxlength="10000" [(ngModel)]="f.message" name="message" placeholder="Share specifications, delivery location, or timeline..." class="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm focus:outline-none focus:border-brand"></textarea>
            </div>

            <button
              type="submit"
              [disabled]="quoteSvc.submitting() || loadingOptions() || products().length === 0"
              class="w-full rounded-full bg-brand text-brand-foreground py-3 text-sm font-semibold hover:bg-brand-deep transition-colors disabled:opacity-50"
            >
              {{ quoteSvc.submitting() ? 'Submitting request...' : 'Send quote request' }}
            </button>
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
  shop = inject(ShopService);
  quoteSvc = inject(QuoteService);
  router = inject(Router);
  route = inject(ActivatedRoute);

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
        if (!nigeriaMarket) this.error.set('Nigeria pricing is not available right now. Please refresh and try again.');
        this.products.set(((products?.content as Product[]) || []).filter((product: Product) => product.publicationStatus === 'PUBLISHED'));
        if (this.products().length === 0) this.error.set('No catalogue products are currently available for quotes.');
        if (requestedProductId && this.products().some(product => product.id === requestedProductId)) {
          this.f.productId = requestedProductId;
          this.onProductChanged(requestedProductId);
        }
        this.loadingOptions.set(false);
      },
      error: () => {
        this.error.set('Unable to load quote products. Please refresh and try again.');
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
      error: () => this.error.set('Unable to load variants for this product. Please choose another product.')
    });
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    this.error.set(null);

    if (!this.f.name?.trim() || !this.f.email?.trim()) {
      this.error.set('Please provide your name and email address.');
      return;
    }

    const product = this.selectedProduct();
    const skuId = this.f.skuId || product?.skuId;
    if (!product || !skuId || !this.f.quantity || Number(this.f.quantity) <= 0) {
      this.error.set('Select an available product variant and enter a valid quantity.');
      return;
    }

    const marketId = this.marketId();
    if (!marketId || !this.uuidPattern.test(marketId)) {
      this.error.set('Nigeria pricing is not configured. Refresh the page before requesting a quote.');
      return;
    }
    if (!this.uuidPattern.test(skuId)) {
      this.error.set('This product does not have a valid quoteable SKU. Select another product or activate its SKU in Admin.');
      return;
    }
    const quantity = String(this.f.quantity).trim();
    if (!/^[0-9]+(?:\.[0-9]{1,3})?$/.test(quantity) || Number(quantity) <= 0) {
      this.error.set('Enter a positive quantity with no more than three decimal places.');
      return;
    }

    const selectedOption = this.skuOptions().find(o => o.id === skuId);
    const skuCode = selectedOption?.code || product.sku || skuId;

    this.quoteSvc.submitQuote({
      marketId,
      products: [{ skuId, quantity }],
      subject: `Quote request - ${product.name}`,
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
        const destination = this.shop.user() ? '/account/quotes' : '/shop';
        setTimeout(() => this.router.navigate([destination]), 1500);
      },
      error: (err) => {
        console.error('[QuoteComponent] submit failed:', err);
        const detail = err?.error?.detail || err?.error?.message;
        this.error.set(detail ? `Failed to submit quote request: ${detail}` : 'Failed to submit quote request. Please check your details and try again.');
      }
    });
  }
}
