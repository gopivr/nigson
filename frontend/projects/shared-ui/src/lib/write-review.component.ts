import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideStar } from '@lucide/angular';
import { ReviewService, OwnReview } from './review.service';

@Component({
  selector: 'nigson-write-review',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideStar],
  template: `
    <div class="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" (click)="close.emit()">
      <form class="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-8" (click)="$event.stopPropagation()" (submit)="submit($event)">
        <h3 class="break-words text-xl font-extrabold text-ink">Review {{ productName }}</h3>
        <p class="mt-1 text-sm text-muted-ink">Your review will appear after moderation.</p>

        <div class="mt-5">
          <p class="text-[11px] font-semibold uppercase tracking-widest text-muted-ink">Your rating</p>
          <div class="mt-2 flex gap-1" role="radiogroup" aria-label="Product rating">
            <label *ngFor="let star of stars" class="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-brand/10 focus-within:ring-2 focus-within:ring-brand/40">
              <input class="sr-only" type="radio" name="reviewRating" [value]="star" [(ngModel)]="rating" [attr.aria-label]="star + (star === 1 ? ' star' : ' stars')" />
              <svg lucideStar class="pointer-events-none h-8 w-8 transition-colors" [class.text-brand]="star <= rating" [class.text-hairline]="star > rating" [style.fill]="star <= rating ? 'currentColor' : 'none'"></svg>
            </label>
          </div>
        </div>

        <label class="mt-5 block text-[11px] font-semibold uppercase tracking-widest text-muted-ink">
          Review title <span class="normal-case tracking-normal">(optional)</span>
          <input [(ngModel)]="title" name="reviewTitle" maxlength="160" class="mt-1.5 w-full rounded-xl border border-hairline px-4 py-3 text-sm font-normal text-ink focus:border-brand focus:outline-none" />
        </label>
        <label class="mt-4 block text-[11px] font-semibold uppercase tracking-widest text-muted-ink">
          Review
          <textarea [(ngModel)]="body" name="reviewBody" rows="4" maxlength="5000" placeholder="What did you think of this product?" class="mt-1.5 w-full resize-none rounded-xl border border-hairline px-4 py-3 text-sm font-normal text-ink focus:border-brand focus:outline-none"></textarea>
        </label>
        <p *ngIf="error" role="alert" class="mt-3 text-sm font-semibold text-rose-600">{{ error }}</p>
        <div class="mt-6 flex gap-3">
          <button type="button" (click)="close.emit()" class="flex-1 rounded-full border border-hairline px-5 py-3 text-sm font-semibold">Cancel</button>
          <button type="submit" [disabled]="submitting" class="flex-1 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">{{ submitting ? 'Submitting...' : 'Submit review' }}</button>
        </div>
      </form>
    </div>
  `
})
export class WriteReviewComponent {
  private reviews = inject(ReviewService);
  @Input({ required: true }) productId = '';
  @Input({ required: true }) orderLineId = '';
  @Input() productName = 'this product';
  @Output() close = new EventEmitter<void>();
  @Output() submitted = new EventEmitter<OwnReview>();

  readonly stars = [1, 2, 3, 4, 5];
  rating = 5;
  title = '';
  body = '';
  submitting = false;
  error = '';

  submit(event: Event) {
    event.preventDefault();
    this.error = '';
    if (!this.productId || !this.orderLineId || !this.body.trim()) {
      this.error = 'Please enter your review.';
      return;
    }
    this.submitting = true;
    this.reviews.submitReview({ kind: 'PRODUCT', productId: this.productId, orderLineId: this.orderLineId, rating: this.rating, title: this.title.trim() || undefined, body: this.body.trim() }).subscribe({
      next: result => {
        this.submitting = false;
        const own: OwnReview = { id: result.id, productId: this.productId, orderLineId: this.orderLineId, rating: result.rating, state: result.state, version: result.version, createdAt: new Date().toISOString() };
        this.reviews.ownReviews.update(items => [own, ...items.filter(item => item.orderLineId !== own.orderLineId)]);
        this.submitted.emit(own);
      },
      error: err => {
        this.submitting = false;
        this.error = err?.error?.detail || err?.error?.message || 'Unable to submit the review right now.';
      }
    });
  }
}
