import { Component, inject, computed, OnInit, signal, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { timer, filter, switchMap, catchError, EMPTY, take } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink, ActivatedRoute } from '@angular/router';
import { OrderService, BackendOrder, OrderTracking, OrderReturns, OrderReturn, OrderItem, ReviewService, WriteReviewComponent, RETURN_REASONS, ReturnReasonCode, returnReasonLabel } from 'shared-ui';
import { 
  LucideArrowLeft, LucideXCircle, LucideTruck
} from '@lucide/angular';

@Component({
  selector: 'app-order-detail',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink,
    LucideArrowLeft, LucideXCircle, LucideTruck, WriteReviewComponent
  ],
  template: `
    <div class="w-full min-w-0 space-y-6">
      <a routerLink="/account/orders" class="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline">
        <svg lucideArrowLeft class="h-4 w-4"></svg> Back to orders
      </a>

      <div *ngIf="loading()" class="rounded-2xl border border-hairline bg-white p-8 text-center sm:p-16">
        <p class="text-sm text-muted-ink">Loading order details...</p>
      </div>

      <div *ngIf="!loading() && !order()" class="rounded-2xl border border-hairline bg-white p-8 text-center sm:p-10">
        <p class="text-muted-ink">Order not found.</p>
      </div>

      <ng-container *ngIf="!loading() && order()">
        <div class="min-w-0 rounded-2xl border border-hairline bg-white p-4 sm:p-6 md:p-8">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="min-w-0 flex-1">
              <p class="text-[10px] font-semibold uppercase tracking-widest text-muted-ink">Order Reference</p>
              <h2 class="break-all text-xl font-extrabold text-ink sm:text-2xl">{{ order()?.orderNumber }}</h2>
              <p class="mt-1 text-xs text-muted-ink">Placed {{ formatDate(order()?.createdAt ?? '') }}</p>
            </div>
            <div class="shrink-0 text-left sm:text-right">
              <p class="text-[10px] font-semibold uppercase tracking-widest text-muted-ink">Status</p>
              <span class="mt-1 inline-block rounded-full px-3 py-1 text-xs font-bold" [ngClass]="statusColor(displayStatus())">
                {{ statusLabel(displayStatus()) }}
              </span>
              <div class="mt-2" *ngIf="canCancel()">
                <button
                  (click)="cancelOrder()"
                  [disabled]="cancelling()"
                  class="inline-flex items-center gap-1 rounded-full border border-rose-200 px-3 py-1 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
                >
                  <svg lucideXCircle class="h-3.5 w-3.5"></svg>
                  {{ cancelling() ? 'Requesting...' : 'Cancel Order' }}
                </button>
              </div>
            </div>
          </div>

          <p *ngIf="orderSvcError()" role="alert" class="mt-4 break-words text-sm text-rose-700">{{ orderSvcError() }}</p>
          <div *ngIf="order()?.cancellation" role="status" aria-live="polite" class="mt-4 rounded-xl border border-hairline bg-surface-alt p-4 text-sm text-ink">
            <p>{{ cancellationMessage() }}</p>
            <p *ngIf="refundMessage()" class="mt-1 text-muted-ink">{{ refundMessage() }}</p>
          </div>

          <!-- Tracking section (TASK-45) -->
          <div id="tracking" class="mt-8 scroll-mt-24 border-t border-hairline pt-6">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <svg lucideTruck class="h-4 w-4 shrink-0 text-brand"></svg>
                <p class="text-xs font-semibold uppercase tracking-[0.2em] text-ink/70">Order Progress</p>
              </div>
              <span *ngIf="order()?.trackingNumber" class="break-all text-xs text-muted-ink">
                Tracking: <strong class="font-mono text-ink">{{ order()?.trackingNumber }}</strong>
              </span>
            </div>

            <p *ngIf="tracking()?.trackingNumber" class="mt-3 break-all text-sm text-muted-ink">PandaGo order ID: <span class="font-mono text-ink">{{ tracking()!.trackingNumber }}</span></p>
            <ol class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
              <li *ngFor="let s of getTimeline(); let i = index" class="relative min-w-0">
                <div [ngClass]="['h-1.5 w-full rounded-full transition-colors', isStepDone(s, order()?.status ?? '') ? 'bg-brand' : 'bg-surface-alt']"></div>
                <div class="mt-3 flex items-start gap-2">
                  <div [ngClass]="['grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold', isStepDone(s, order()?.status ?? '') ? 'bg-brand text-white' : 'bg-surface-alt text-muted-ink']">
                    {{ i + 1 }}
                  </div>
                  <p [ngClass]="['min-w-0 break-words text-xs font-semibold', isStepDone(s, order()?.status ?? '') ? 'text-ink' : 'text-muted-ink']">{{ statusLabel(s) }}</p>
                </div>
              </li>
            </ol>

            <div *ngIf="tracking()?.scans?.length" class="mt-6 ml-2 space-y-4 border-l-2 border-brand pl-4">
              <div *ngFor="let scan of tracking()!.scans" class="relative min-w-0">
                <div class="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand"></div>
                <p class="break-words text-sm font-semibold text-ink">{{ scan.status }}</p>
                <p class="text-xs text-muted-ink">{{ scan.timestamp | date:'medium' }}<ng-container *ngIf="scan.location"> &bull; {{ scan.location }}</ng-container></p>
                <p *ngIf="scan.description" class="mt-1 break-words text-xs text-muted-ink">{{ scan.description }}</p>
              </div>
            </div>
            <p *ngIf="tracking() && !tracking()!.scans.length" class="mt-5 text-xs text-muted-ink">
              No tracking events yet. Shipment updates appear here after dispatch.
            </p>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-6 md:grid-cols-3">
          <!-- Order Items -->
          <div class="min-w-0 space-y-6 md:col-span-2">
            <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6">
              <h3 class="mb-4 border-b border-hairline pb-4 text-sm font-extrabold uppercase tracking-widest">Items ({{ order()?.items?.length ?? 0 }})</h3>
              <ul class="space-y-4">
                <li *ngFor="let item of order()?.items" class="flex min-w-0 gap-3 sm:gap-4">
                  <img *ngIf="item.imageUrl" [src]="item.imageUrl" alt="" class="h-16 w-16 shrink-0 rounded-xl border border-hairline object-cover sm:h-20 sm:w-20" />
                  <div class="min-w-0 flex-1">
                    <p class="break-words text-sm font-semibold text-ink">{{ item.name }}</p>
                    <p class="break-all font-mono text-xs text-muted-ink">SKU: {{ item.sku }}</p>
                    <div class="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span class="font-medium text-muted-ink">{{ formatPrice(item.unitPriceMinorUnits) }} &times; {{ item.quantity }}</span>
                      <span class="font-bold text-ink">{{ formatPrice(item.unitPriceMinorUnits * item.quantity) }}</span>
                    </div>
                    <div *ngIf="order()?.status === 'DELIVERED'" class="mt-3">
                      <button *ngIf="!reviewState(item.lineId) && item.productId" type="button" (click)="reviewItem.set(item)" class="rounded-full border border-brand px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white">
                        Write a review
                      </button>
                      <span *ngIf="reviewState(item.lineId) as state" class="inline-flex rounded-full bg-surface-alt px-3 py-1.5 text-xs font-semibold text-muted-ink">
                        {{ reviewStateLabel(state) }}
                      </span>
                    </div>
                  </div>
                </li>
              </ul>
            </div>

            <!-- Returns (API-237/238) -->
            <div *ngIf="returns()" class="rounded-2xl border border-hairline bg-white p-4 sm:p-6">
              <h3 class="mb-4 border-b border-hairline pb-4 text-sm font-extrabold uppercase tracking-widest">Returns</h3>

              <p *ngIf="!returns()!.delivered" class="text-xs text-muted-ink">
                Returns become available after this order has been delivered.
              </p>

              <div *ngIf="returns()!.requests.length" class="space-y-3">
                <div *ngFor="let item of returns()!.requests" class="min-w-0 rounded-xl border border-hairline bg-surface-alt/40 p-4">
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <p class="break-words text-sm font-semibold text-ink">{{ item.productName }} &times; {{ item.quantity }}</p>
                      <p class="text-xs text-muted-ink">Requested {{ formatDate(item.createdAt) }}<span *ngIf="item.reasonCode"> &middot; {{ reasonLabel(item.reasonCode) }}</span></p>
                    </div>
                    <span class="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-ink">{{ returnStateLabel(item.state) }}</span>
                  </div>
                  <p class="mt-2 break-words text-xs text-muted-ink">{{ returnMessage(item) }}</p>
                  <p *ngIf="item.instructions" class="mt-2 break-words rounded-lg bg-white p-3 text-xs text-ink">
                    <span class="font-semibold">Return instructions:</span> {{ item.instructions }}
                  </p>
                  <p *ngIf="item.receiptReference" class="mt-2 break-all text-xs text-muted-ink">
                    Receipt reference: <span class="font-mono text-ink">{{ item.receiptReference }}</span>
                  </p>
                  <p *ngIf="item.refundState" class="mt-2 text-xs text-muted-ink">{{ returnRefundMessage(item) }}</p>
                </div>
              </div>

              <div *ngIf="returns()!.delivered && returnableLines().length" class="mt-5 space-y-3 border-t border-hairline pt-4">
                <p class="text-xs font-semibold uppercase tracking-widest text-muted-ink">Request another return</p>
                <label class="block text-xs font-semibold text-ink">
                  Product
                  <select [(ngModel)]="returnLineId" class="mt-1 w-full min-w-0 rounded-xl border border-hairline bg-white px-3 py-2 text-sm font-normal focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20">
                    <option *ngFor="let line of returnableLines()" [value]="line.orderLineId">
                      {{ line.name }} ({{ line.availableQuantity }} available)
                    </option>
                  </select>
                  <span *ngIf="selectedReturnLine()?.returnBy as returnBy" class="mt-1 block text-[11px] font-normal text-muted-ink">Return by {{ formatDate(returnBy) }}</span>
                </label>
                <label class="block text-xs font-semibold text-ink">
                  Quantity
                  <input type="number" [min]="scaleStep()" [max]="selectedReturnLine()?.availableQuantity ?? scaleStep()" [step]="scaleStep()" [(ngModel)]="returnQuantity" class="mt-1 w-full min-w-0 rounded-xl border border-hairline bg-white px-3 py-2 text-sm font-normal focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20">
                </label>
                <label class="block text-xs font-semibold text-ink">
                  Reason
                  <select [(ngModel)]="returnReasonCode" class="mt-1 w-full min-w-0 rounded-xl border border-hairline bg-white px-3 py-2 text-sm font-normal focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20">
                    <option value="" disabled>Select a reason</option>
                    <option *ngFor="let reason of returnReasons" [value]="reason.code">{{ reason.label }}</option>
                  </select>
                </label>
                <label class="block text-xs font-semibold text-ink">
                  Details
                  <textarea rows="3" maxlength="500" [(ngModel)]="returnReason" placeholder="Describe the problem (at least 10 characters)" class="mt-1 w-full min-w-0 rounded-xl border border-hairline bg-white px-3 py-2 text-sm font-normal focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"></textarea>
                </label>
                <p *ngIf="returnError()" role="alert" class="break-words text-xs text-rose-700">{{ returnError() }}</p>
                <button (click)="submitReturn()" [disabled]="returning()" class="rounded-xl bg-brand px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                  {{ returning() ? 'Submitting...' : 'Request return' }}
                </button>
              </div>

              <p *ngIf="returns()!.delivered && !returnableLines().length && closedWindow() as closedOn" class="mt-3 text-xs text-muted-ink">
                The return window closed on {{ formatDate(closedOn) }}. For faults covered by warranty, contact support with your order number.
              </p>
              <p *ngIf="returns()!.delivered && !returnableLines().length && !closedWindow() && !returns()!.requests.length" class="mt-3 text-xs text-muted-ink">
                No delivered quantity remains available to return.
              </p>
            </div>
          </div>

          <!-- Totals and Delivery -->
          <div class="min-w-0 space-y-6">
            <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6">
              <h3 class="mb-4 border-b border-hairline pb-4 text-sm font-extrabold uppercase tracking-widest">Payment Summary</h3>
              <dl class="space-y-2 text-sm">
                <div class="flex justify-between gap-3 text-muted-ink"><dt>Subtotal</dt><dd class="shrink-0">{{ formatPrice(order()?.subtotalMinorUnits ?? 0) }}</dd></div>
                <div class="flex justify-between gap-3 text-muted-ink"><dt>Shipping</dt><dd class="shrink-0">{{ formatPrice(order()?.shippingMinorUnits ?? 0) }}</dd></div>
                <div class="flex justify-between gap-3 text-muted-ink"><dt>Tax</dt><dd class="shrink-0">{{ formatPrice(order()?.taxMinorUnits ?? 0) }}</dd></div>
                <div class="mt-4 flex justify-between gap-3 border-t border-hairline pt-4 text-base font-extrabold text-ink">
                  <dt>{{ paymentTotalLabel() }}</dt><dd class="shrink-0">{{ formatPrice(order()?.totalMinorUnits ?? 0) }}</dd>
                </div>
              </dl>
            </div>
            
            <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6">
              <h3 class="mb-4 border-b border-hairline pb-4 text-sm font-extrabold uppercase tracking-widest">Delivery Address</h3>
              <p class="break-words text-sm font-bold text-ink">{{ order()?.buyerContact?.fullName }}</p>
              <p class="mt-1 break-words text-xs leading-relaxed text-muted-ink">
                {{ order()?.deliveryAddress?.line1 }}<br/>
                <ng-container *ngIf="order()?.deliveryAddress?.line2">
                  {{ order()?.deliveryAddress?.line2 }}<br/>
                </ng-container>
                {{ order()?.deliveryAddress?.city }}, {{ order()?.deliveryAddress?.state }} {{ order()?.deliveryAddress?.postalCode }}<br/>
                {{ order()?.deliveryAddress?.countryCode }}
              </p>
              <p *ngIf="order()?.buyerContact?.phone" class="mt-2 break-words text-xs text-muted-ink">
                Phone: {{ order()?.buyerContact?.phone }}
              </p>
            </div>
          </div>
        </div>
      </ng-container>
      <nigson-write-review *ngIf="reviewItem() as item" [productId]="item.productId!" [orderLineId]="item.lineId" [productName]="item.name" (close)="reviewItem.set(null)" (submitted)="reviewItem.set(null)" />
    </div>
  `
})
export class OrderDetailComponent implements OnInit {
  private orderSvc = inject(OrderService);
  private reviewSvc = inject(ReviewService);
  private destroyRef = inject(DestroyRef);
  route = inject(ActivatedRoute);

  readonly order = signal<BackendOrder | null>(null);
  readonly tracking = signal<OrderTracking | null>(null);
  readonly returns = signal<OrderReturns | null>(null);
  readonly loading = signal(true);
  readonly cancelling = signal(false);
  readonly returning = signal(false);
  readonly reviewItem = signal<OrderItem | null>(null);
  returnLineId = '';
  returnQuantity = 1;
  returnReason = '';
  returnReasonCode: ReturnReasonCode | '' = '';
  readonly returnReasons = RETURN_REASONS;
  reasonLabel(code: string | null) { return returnReasonLabel(code); }

  /** Latest passed return deadline when no product can still be returned, else null. */
  closedWindow(): string | null {
    const now = Date.now();
    const passed = (this.returns()?.lines ?? []).map(line => line.returnBy).filter((d): d is string => !!d && Date.parse(d) <= now);
    return passed.length ? passed.sort().at(-1)! : null;
  }

  ngOnInit() {
    const id = this.route.snapshot.paramMap.get("id") ?? this.route.snapshot.paramMap.get("orderId") ?? "";
    if (id) {
      timer(5000, 5000).pipe(
        take(120),
        filter(() => !!this.order()?.cancellation),
        switchMap(() => this.orderSvc.getOrder(id).pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroyRef)
      ).subscribe(o => this.order.set(o));
      this.orderSvc.getOrder(id).subscribe({
        next: o => {
          this.order.set(o);
          this.loading.set(false);
          this.scrollToTracking();
          this.loadReturns(o.orderId || id);
          this.reviewSvc.getMyReviews().subscribe();
          this.orderSvc.getTracking(id).subscribe(t => {
            if (t) this.tracking.set(t);
          });
        },
        error: () => this.loading.set(false)
      });
    }
  }

  formatPrice(minorUnits: number) { return this.orderSvc.formatPrice(minorUnits); }  statusLabel(status: string) { return this.orderSvc.statusLabel(status); }
  statusColor(status: string) { return this.orderSvc.statusColor(status); }
  formatDate(d: string) {
    if (!d) return '-';
    return new Date(d).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
  }

  cancelOrder() {
    const o = this.order();
    if (!o) return;
    if (!this.canCancel() || !confirm('Request cancellation? Delivery cancellation must be confirmed and any refund requires review.')) return;
    this.cancelling.set(true);
    this.orderSvc.cancelOrder(o.orderId).subscribe(updated => {
      this.cancelling.set(false);
      if (updated) this.order.set(updated);
    });
  }

  private loadReturns(orderId: string) {
    this.orderSvc.getReturns(orderId).subscribe(view => {
      this.returns.set(view);
      const lines = view?.lines.filter(line => line.availableQuantity > 0) ?? [];
      if (!lines.some(line => line.orderLineId === this.returnLineId)) {
        this.returnLineId = lines[0]?.orderLineId ?? '';
        this.returnQuantity = Math.min(this.scaleStep(), lines[0]?.availableQuantity ?? this.scaleStep());
      }
    });
  }

  returnableLines() {
    return this.returns()?.lines.filter(line => line.availableQuantity > 0) ?? [];
  }

  selectedReturnLine() {
    return this.returnableLines().find(line => line.orderLineId === this.returnLineId) ?? null;
  }

  scaleStep(): number {
    const scale = this.selectedReturnLine()?.quantityScale ?? 0;
    return 1 / Math.pow(10, scale);
  }

  submitReturn() {
    const order = this.order();
    const line = this.selectedReturnLine();
    const quantity = Number(this.returnQuantity);
    if (!order || !line || !this.returnReasonCode || !Number.isFinite(quantity) || quantity <= 0 || quantity > line.availableQuantity) return;
    this.returning.set(true);
    this.orderSvc.requestReturn(order.orderId, line.orderLineId, quantity, this.returnReasonCode, this.returnReason.trim()).subscribe(item => {
      this.returning.set(false);
      if (item) {
        this.returnReason = '';
        this.returnReasonCode = '';
        this.returnQuantity = this.scaleStep();
        this.loadReturns(order.orderId);
      }
    });
  }

  returnError() { return this.orderSvc.returnError(); }

  returnStateLabel(state: string): string {
    return ({ REQUESTED: 'Under review', APPROVED: 'Approved', REJECTED: 'Not approved', RECEIVED: 'Received' } as Record<string, string>)[state] ?? state;
  }

  returnMessage(item: OrderReturn): string {
    if (item.state === 'REQUESTED') return 'Operations are reviewing this request against the returns policy recorded with your order.';
    if (item.state === 'APPROVED') return 'This return is approved. Follow the return instructions recorded by Operations.';
    if (item.state === 'REJECTED') return item.decisionReason ? `Not approved: ${item.decisionReason}` : 'This return was not approved.';
    return item.restock === false
      ? 'Received and inspected. This item was not returned to saleable stock.'
      : 'Received and inspected. Your refund remains a separate Finance decision.';
  }

  returnRefundMessage(item: OrderReturn): string {
    const state = item.refundState;
    if (state === 'SUCCEEDED') return 'Refund completed.';
    if (state === 'REJECTED' || state === 'FAILED') return 'Refund needs attention. Please contact support.';
    if (state === 'REQUESTED') return 'A refund is awaiting Finance approval.';
    return 'A refund is being processed. We will update this request when it is confirmed.';
  }

  reviewState(orderLineId: string) { return this.reviewSvc.reviewForLine(orderLineId)?.state; }

  reviewStateLabel(state: string): string {
    return ({ PENDING: 'Review awaiting moderation', PUBLISHED: 'Review published', REJECTED: 'Review not published', WITHDRAWN: 'Review withdrawn' } as Record<string, string>)[state] ?? 'Review submitted';
  }

  getTimeline(): string[] {
    return this.isCashOnDelivery() ? ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'] : ['PENDING', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED'];
  }

  isStepDone(step: string, status: string): boolean {
    const order = this.getTimeline();
    const displayStatus = this.isCashOnDelivery() && status === 'PENDING' ? 'CONFIRMED' : status;
    const current = order.indexOf(displayStatus);
    return current >= 0 && current >= order.indexOf(step);
  }

  isCashOnDelivery(): boolean { return this.order()?.paymentMethod === 'CASH_ON_DELIVERY'; }
  displayStatus(): string {
    return this.isCashOnDelivery() && this.order()?.status === 'PENDING' ? 'CONFIRMED' : this.order()?.status ?? '';
  }
  paymentTotalLabel(): string {
    if (this.isCashOnDelivery() && this.order()?.paymentStatus === 'UNPAID') return 'Amount due on delivery';
    return this.order()?.paymentStatus === 'PAID' ? 'Total paid' : 'Order total';
  }

  canCancel(): boolean {
    const order = this.order();
    return order?.cancellationAllowed === true && !order.cancellation;
  }

  orderSvcError() { return this.orderSvc.cancellationError(); }

  cancellationMessage(): string {
    const state = this.order()?.cancellation?.state;
    return ({ REQUESTED: 'Cancellation requested. We are checking your order.',
      WAITING_PAYMENT: 'Cancellation requested. We are checking the payment outcome.',
      WAITING_CARRIER: 'Cancellation requested. We are waiting for delivery cancellation confirmation.',
      QUEUED: 'Cancellation request submitted. We are waiting for delivery confirmation.',
      UNKNOWN: 'Cancellation status is being confirmed with the delivery provider.',
      CANCELLED: 'Your order has been cancelled.',
      REJECTED: 'The delivery provider rejected the cancellation. Your order will continue.' } as Record<string, string>)[state ?? ''] ?? '';
  }

  refundMessage(): string {
    const state = this.order()?.cancellation?.refundState;
    if (!state) return '';
    if (state === 'SUCCEEDED') return 'Your refund has been processed.';
    if (['FAILED', 'REJECTED'].includes(state)) return 'Your refund needs attention. Please contact support.';
    if (state === 'REQUESTED') return 'Your refund is awaiting Finance review.';
    return 'Your refund is being processed. We will update this order when it is confirmed.';
  }

  private scrollToTracking() {
    if (this.route.snapshot.fragment !== 'tracking') return;
    setTimeout(() => document.getElementById('tracking')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }
}
