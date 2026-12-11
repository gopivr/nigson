import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CartService, OrderService, ShopService } from 'shared-ui';
import type { BackendOrder } from 'shared-ui';
import { 
  LucidePackage, LucideArrowRight, LucideDownload, 
  LucideRotateCcw, LucideTruck, LucideEye 
} from '@lucide/angular';

@Component({
  selector: 'app-orders-list',
  standalone: true,
  imports: [
    CommonModule, RouterLink,
    LucidePackage, LucideArrowRight, LucideDownload, 
    LucideRotateCcw, LucideTruck, LucideEye
  ],
  template: `
    <div *ngIf="!orders().length" class="rounded-2xl border border-hairline bg-surface-alt p-6 text-center sm:p-12">
      <div class="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white">
        <svg lucidePackage class="h-7 w-7 text-brand"></svg>
      </div>
      <h2 class="mt-5 text-2xl font-extrabold">No orders yet</h2>
      <p class="mt-2 text-sm text-muted-ink">Your placed orders will appear here.</p>
      <a routerLink="/products" class="mt-6 inline-flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-deep">
        Shop products <svg lucideArrowRight class="h-4 w-4"></svg>
      </a>
    </div>

    <div *ngIf="orders().length" class="w-full min-w-0 space-y-4">
      <div *ngFor="let o of orders()" class="min-w-0 rounded-2xl border border-hairline bg-white p-4 sm:p-5">
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_2fr_1fr_auto] lg:items-center">
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-widest text-muted-ink">Order</p>
            <p class="break-all font-bold text-ink">{{ o.orderNumber }}</p>
            <p class="mt-1 text-xs text-muted-ink">{{ formatDate(o.createdAt) }}</p>
          </div>
          <div class="flex min-w-0 items-center gap-3">
            <img *ngIf="o.items[0]?.imageUrl" [src]="o.items[0].imageUrl" alt="" class="h-14 w-14 shrink-0 rounded-lg border border-hairline object-cover" />
            <div class="min-w-0 flex-1">
              <p class="break-words text-sm font-semibold line-clamp-2 sm:line-clamp-1">
                {{ o.items[0]?.name }}
                <span *ngIf="o.items?.length > 1"> +{{ o.items?.length - 1 }} more</span>
              </p>
              <p class="text-xs text-muted-ink">Qty: {{ getTotalQty(o) }} &bull; {{ formatPrice(o.totalMinorUnits) }}</p>
            </div>
          </div>
          <div class="min-w-0 space-y-1.5">
            <span 
              class="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
              [ngClass]="getStatusColor(o.status)"
            >
              {{ o.paymentMethod === 'CASH_ON_DELIVERY' && o.status === 'PENDING' ? 'CONFIRMED' : o.status }}
            </span>
            <span class="block text-[10px] font-semibold" [class.text-amber-700]="o.paymentMethod === 'CASH_ON_DELIVERY' && o.paymentStatus === 'UNPAID'" [class.text-emerald-700]="o.paymentStatus === 'PAID'">
              {{ o.paymentMethod === 'CASH_ON_DELIVERY' && o.paymentStatus === 'UNPAID' ? 'Cash on delivery · Due' : 'Payment: ' + o.paymentStatus }}
            </span>
          </div>
          <div class="flex flex-wrap justify-start gap-2 lg:justify-end">
            <a [routerLink]="['/account/orders', o.orderId]" class="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-hairline px-3 py-2 text-xs font-semibold hover:border-brand hover:text-brand">
              <svg lucideEye class="h-3.5 w-3.5 shrink-0"></svg> Details
            </a>
            <a [routerLink]="['/account/orders', o.orderId]" fragment="tracking" class="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-hairline px-3 py-2 text-xs font-semibold hover:border-brand hover:text-brand">
              <svg lucideTruck class="h-3.5 w-3.5 shrink-0"></svg> Track
            </a>
            <button (click)="downloadInvoice(o)" class="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-hairline px-3 py-2 text-xs font-semibold hover:border-brand hover:text-brand">
              <svg lucideDownload class="h-3.5 w-3.5 shrink-0"></svg> Invoice
            </button>
            <button (click)="buyAgain(o)" [disabled]="buyAgainPending() === o.orderId" class="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-brand px-3 py-2 text-xs font-semibold text-white hover:bg-brand-deep disabled:cursor-wait disabled:opacity-60">
              <svg lucideRotateCcw class="h-3.5 w-3.5 shrink-0"></svg> {{ buyAgainPending() === o.orderId ? 'Adding...' : 'Buy Again' }}
            </button>
          </div>
        </div>
      </div>

      <div *ngIf="totalOrders() > pageSize" class="flex flex-col gap-3 border-t border-hairline pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p class="text-sm text-muted-ink">
          Showing {{ firstOrderNumber() }}–{{ lastOrderNumber() }} of {{ totalOrders() }} orders
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            (click)="previousPage()"
            [disabled]="currentPage() === 0 || loading()"
            class="min-h-[38px] rounded-full border border-hairline px-4 py-2 text-xs font-semibold transition-colors hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span class="min-w-0 px-2 text-center text-xs font-semibold text-muted-ink">Page {{ currentPage() + 1 }} of {{ totalPages() }}</span>
          <button
            type="button"
            (click)="nextPage()"
            [disabled]="currentPage() >= totalPages() - 1 || loading()"
            class="min-h-[38px] rounded-full border border-hairline px-4 py-2 text-xs font-semibold transition-colors hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  `
})
export class OrdersListComponent implements OnInit {
  private orderSvc = inject(OrderService);
  shop = inject(ShopService);
  cart = inject(CartService);
  private router = inject(Router);
  readonly buyAgainPending = signal<string | null>(null);

  orders = this.orderSvc.orders;
  loading = this.orderSvc.loading;
  readonly pageSize = 6;
  readonly currentPage = signal(0);
  readonly totalOrders = this.orderSvc.totalElements;
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalOrders() / this.pageSize)));
  readonly firstOrderNumber = computed(() => this.totalOrders() === 0 ? 0 : this.currentPage() * this.pageSize + 1);
  readonly lastOrderNumber = computed(() => Math.min((this.currentPage() + 1) * this.pageSize, this.totalOrders()));

  ngOnInit() {
    this.loadPage(0);
  }

  loadPage(page: number) {
    const target = Math.max(0, Math.min(page, this.totalPages() - 1));
    this.currentPage.set(target);
    this.orderSvc.loadOrders(target, this.pageSize).subscribe(result => {
      if (result && target >= Math.max(1, result.totalPages)) {
        this.loadPage(Math.max(0, result.totalPages - 1));
      }
    });
  }

  previousPage() {
    this.loadPage(this.currentPage() - 1);
  }

  nextPage() {
    this.loadPage(this.currentPage() + 1);
  }

  formatDate(dateStr: string) {
    return new Date(dateStr).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
  }

  getTotalQty(order: any) {
    return order.items.reduce((n: number, i: any) => n + (i.quantity ?? i.qty ?? 0), 0);
  }

  formatPrice(minorUnits: number) {
    return this.orderSvc.formatPrice(minorUnits);
  }

  getStatusColor(status: string) {
    return this.orderSvc.statusColor(status);
  }

  getStatusLabel(status: string) {
    return this.orderSvc.statusLabel(status);
  }

  /** Generate a printable invoice from the verified order record; no financial value is invented. */
  downloadInvoice(order: BackendOrder) {
    const html = this.invoiceHtml(order);
    const printWindow = window.open('', '_blank', 'width=900,height=720');
    if (!printWindow) {
      this.saveInvoice(html, order);
      return;
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    setTimeout(() => {
      try {
        printWindow.focus();
        printWindow.print();
      } catch { /* the invoice remains open for manual printing */ }
    }, 400);
  }

  private saveInvoice(html: string, order: BackendOrder) {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `invoice-${order.orderNumber || order.orderId}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private invoiceHtml(order: BackendOrder): string {
    const rows = order.items.map(item => `
      <tr>
        <td>${this.escapeHtml(item.name)}<div class="sku">${this.escapeHtml(item.sku)}</div></td>
        <td class="num">${item.quantity}</td>
        <td class="num">${this.formatPrice(item.unitPriceMinorUnits)}</td>
        <td class="num">${this.formatPrice(item.unitPriceMinorUnits * item.quantity)}</td>
      </tr>`).join('');
    const discount = order.discountMinorUnits > 0
      ? `<div class="row"><span>Discount</span><span>-${this.formatPrice(order.discountMinorUnits)}</span></div>` : '';
    const refunded = order.refundedMinorUnits > 0
      ? `<div class="row"><span>Refunded</span><span>-${this.formatPrice(order.refundedMinorUnits)}</span></div>` : '';
    const paid = order.paymentStatus === 'PAID';
    const address = order.deliveryAddress;
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Invoice ${this.escapeHtml(order.orderNumber)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:Arial,Helvetica,sans-serif;color:#1d1d1f;margin:0;padding:40px;font-size:13px}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #D62828;padding-bottom:18px}
  .brand{font-size:30px;font-weight:800;letter-spacing:.08em;color:#D62828}
  .title{text-align:right}
  .title h1{margin:0;font-size:22px}
  .title p{margin:4px 0 0;color:#666}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:26px 0}
  .label{font-size:10px;text-transform:uppercase;letter-spacing:.14em;color:#777;margin-bottom:5px}
  .value{font-weight:700;font-size:14px}
  .muted{color:#555;line-height:1.6}
  .badge{display:inline-block;padding:3px 10px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.08em;background:${paid ? '#dcfce7;color:#166534' : '#fef3c7;color:#92400e'}}
  table{width:100%;border-collapse:collapse;margin-top:12px}
  th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.12em;color:#777;border-bottom:1px solid #ddd;padding:8px 6px}
  td{padding:10px 6px;border-bottom:1px solid #eee;vertical-align:top}
  .num{text-align:right;white-space:nowrap}
  .sku{font-size:10px;color:#888;margin-top:2px}
  .totals{margin:18px 0 0 auto;width:280px}
  .row{display:flex;justify-content:space-between;padding:5px 0;color:#444}
  .row.total{border-top:2px solid #1d1d1f;margin-top:8px;padding-top:10px;font-size:16px;font-weight:800;color:#1d1d1f}
  footer{margin-top:34px;border-top:1px solid #ddd;padding-top:14px;color:#777;font-size:11px;line-height:1.6}
  @media print{body{padding:20px}.no-print{display:none}}
</style></head>
<body>
  <div class="head">
    <div><div class="brand">NIGSON</div><div class="muted">Order invoice</div></div>
    <div class="title">
      <h1>${this.escapeHtml(order.orderNumber)}</h1>
      <p>Placed ${this.formatDate(order.createdAt)}</p>
      <p><span class="badge">PAYMENT: ${this.escapeHtml(order.paymentStatus)}</span></p>
    </div>
  </div>
  <div class="grid">
    <div>
      <div class="label">Billed to</div>
      <div class="value">${this.escapeHtml(order.buyerContact.fullName)}</div>
      <div class="muted">${this.escapeHtml(order.buyerContact.email)}${order.buyerContact.phone ? `<br>${this.escapeHtml(order.buyerContact.phone)}` : ''}</div>
    </div>
    <div>
      <div class="label">Deliver to</div>
      <div class="muted">${this.escapeHtml(address.line1)}<br>${this.escapeHtml(address.city)}, ${this.escapeHtml(address.state)} ${this.escapeHtml(address.postalCode)}<br>${this.escapeHtml(address.countryCode)}</div>
    </div>
  </div>
  <table>
    <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div class="row"><span>Subtotal</span><span>${this.formatPrice(order.subtotalMinorUnits)}</span></div>
    ${discount}
    <div class="row"><span>Delivery</span><span>${this.formatPrice(order.shippingMinorUnits)}</span></div>
    <div class="row"><span>Tax</span><span>${this.formatPrice(order.taxMinorUnits)}</span></div>
    ${refunded}
    <div class="row total"><span>Total</span><span>${this.formatPrice(order.totalMinorUnits)}</span></div>
  </div>
  <footer>
    Generated from the verified order record (version ${order.version}) on ${this.escapeHtml(new Date().toLocaleString('en-NG'))}.<br>
    Order status: ${this.escapeHtml(order.status)} &bull; Fulfillment: ${this.escapeHtml(order.deliveryMethod)}.
  </footer>
</body></html>`;
  }

  private escapeHtml(value: unknown): string {
    const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, ch => entities[ch]);
  }

  /** TASK-36: Buy again — adds each order item back to server cart */
  async buyAgain(order: any) {
    if (this.buyAgainPending()) return;
    this.buyAgainPending.set(order.orderId);
    try {
      for (const item of (order.items as import('shared-ui').OrderItem[])) {
        const result = await firstValueFrom(this.cart.addItem(item.skuId, item.quantity ?? 1));
        if (!result) throw new Error('We could not add every item from this order to your cart.');
      }
      await this.router.navigate(['/cart']);
    } catch (error: any) {
      this.shop.showToast(error?.message || 'We could not add this order to your cart. Please try again.');
    } finally {
      this.buyAgainPending.set(null);
    }
  }
}
