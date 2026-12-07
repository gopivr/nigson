import { Component, inject, signal } from '@angular/core';
import { AnalyticsService } from './analytics.service';

@Component({
  selector: 'ui-consent-banner',
  standalone: true,
  template: `
    @if (analytics.bannerOpen()) {
      <section role="dialog" aria-modal="false" aria-labelledby="consent-title"
        class="fixed inset-x-3 bottom-3 z-[60] mx-auto max-w-2xl rounded-2xl border border-border bg-white p-5 text-sm text-ink shadow-[0_20px_50px_-15px_rgba(0,0,0,0.35)] sm:bottom-5">
        <h2 id="consent-title" class="text-base font-bold">Cookies on Nigson</h2>
        <p class="mt-1 text-muted-ink">
          We use essential cookies to run the shop. With your permission we also use analytics cookies to understand how
          the site is used, and marketing cookies so our advertising partners (such as Google, Meta, TikTok and Snapchat)
          can measure and personalise ads. You can change this at any time from "Cookie settings" in the footer.
        </p>
        @if (choosing()) {
          <div class="mt-3 space-y-2">
            <label class="flex items-start gap-2"><input type="checkbox" checked disabled class="mt-1" /> <span><strong>Essential</strong> - always on; needed for sign-in, cart and checkout.</span></label>
            <label class="flex items-start gap-2"><input type="checkbox" class="mt-1" [checked]="analyticsChoice()" (change)="analyticsChoice.set($any($event.target).checked)" /> <span><strong>Analytics</strong> - anonymous usage and sales measurement.</span></label>
            <label class="flex items-start gap-2"><input type="checkbox" class="mt-1" [checked]="marketingChoice()" (change)="marketingChoice.set($any($event.target).checked)" /> <span><strong>Marketing</strong> - ad measurement and personalisation by advertising partners.</span></label>
          </div>
        }
        <div class="mt-4 flex flex-wrap justify-end gap-2">
          @if (choosing()) {
            <button type="button" (click)="save()" class="rounded-full border border-border px-4 py-2 font-semibold hover:bg-muted">Save choices</button>
          } @else {
            <button type="button" (click)="startChoosing()" class="rounded-full border border-border px-4 py-2 font-semibold hover:bg-muted">Choose</button>
          }
          <button type="button" (click)="analytics.choose({ analytics: false, marketing: false })" class="rounded-full border border-border px-4 py-2 font-semibold hover:bg-muted">Reject optional</button>
          <button type="button" (click)="analytics.choose({ analytics: true, marketing: true })" class="rounded-full bg-ink px-4 py-2 font-semibold text-white hover:bg-brand">Accept all</button>
        </div>
      </section>
    }
  `,
})
export class ConsentBannerComponent {
  readonly analytics = inject(AnalyticsService);
  readonly choosing = signal(false);
  readonly analyticsChoice = signal(false);
  readonly marketingChoice = signal(false);

  startChoosing(): void {
    const current = this.analytics.consent();
    this.analyticsChoice.set(current?.analytics ?? false);
    this.marketingChoice.set(current?.marketing ?? false);
    this.choosing.set(true);
  }

  save(): void {
    this.analytics.choose({ analytics: this.analyticsChoice(), marketing: this.marketingChoice() });
    this.choosing.set(false);
  }
}
