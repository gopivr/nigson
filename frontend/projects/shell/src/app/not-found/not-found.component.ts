import { Component, OnInit, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { PageMetaService } from 'shared-ui';

/** Friendly "page not found" for unknown shopper URLs (marked noindex). */
@Component({
  selector: 'app-not-found',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="mx-auto max-w-lg px-4 py-20 text-center">
      <p class="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand">Page not found</p>
      <h1 class="mt-3 text-3xl font-extrabold tracking-[-0.02em]">We couldn't find that page</h1>
      <p class="mt-3 text-sm text-muted-ink">The link may be out of date or the page may have moved. Try a search or head back to the shop.</p>
      <form class="mt-8 flex gap-2" (submit)="$event.preventDefault(); search(q.value)">
        <input #q type="search" name="q" placeholder="Search products" aria-label="Search products"
          class="min-h-[44px] min-w-0 flex-1 rounded-full border border-hairline px-4 text-sm focus:border-brand focus:outline-none" />
        <button type="submit" class="min-h-[44px] rounded-full bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-deep">Search</button>
      </form>
      <div class="mt-6 flex flex-wrap justify-center gap-2">
        <a routerLink="/products" class="inline-flex min-h-[44px] items-center rounded-full bg-ink px-5 text-sm font-semibold text-white">Shop all products</a>
        <a routerLink="/" class="inline-flex min-h-[44px] items-center rounded-full border border-hairline px-5 text-sm font-semibold">Home</a>
        <a routerLink="/contact" class="inline-flex min-h-[44px] items-center rounded-full border border-hairline px-5 text-sm font-semibold">Contact us</a>
      </div>
    </section>
  `,
})
export class NotFoundComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly meta = inject(PageMetaService);

  ngOnInit(): void {
    this.meta.set('Page not found');
    this.meta.noIndex();
  }

  search(value: string): void {
    const q = value.trim();
    this.router.navigate(['/products'], { queryParams: q ? { q } : {} });
  }
}
