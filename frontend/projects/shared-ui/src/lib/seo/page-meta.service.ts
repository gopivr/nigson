import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { documentTitle, pageMeta, summary } from './page-meta';

/** Sets the browser title and meta description per page (shell on navigation; pages refine it once data loads). */
@Injectable({ providedIn: 'root' })
export class PageMetaService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);

  forUrl(url: string): void {
    const page = pageMeta(url);
    this.apply(page.title, page.description);
    if (page.noindex) this.noIndex();
  }

  /** Page-specific title such as a product name; `description` falls back to the current one. */
  set(title: string, description?: string | null): void {
    this.apply(documentTitle(title), description ? summary(description) : null);
  }

  /** Marks the current page as not to be indexed (not-found pages). */
  noIndex(): void {
    this.meta.updateTag({ name: 'robots', content: 'noindex' });
  }

  private apply(title: string, description: string | null): void {
    this.title.setTitle(title);
    if (description) this.meta.updateTag({ name: 'description', content: description });
    this.meta.removeTag("name='robots'");
  }
}
