import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs/operators';
import { CmsService, PAGES } from 'shared-ui';
import { 
  LucideTruck, 
  LucideRefreshCcw, 
  LucideMessageCircleQuestion, 
  LucideLifeBuoy
} from '@lucide/angular';

const PAGE_ICONS: Record<string, string> = {
  shipping: 'truck',
  returns: 'refresh-ccw',
  faqs: 'message-circle-question',
  help: 'life-buoy',
};

@Component({
  selector: 'app-support',
  standalone: true,
  imports: [
    CommonModule, RouterLink, 
    LucideTruck, LucideRefreshCcw, LucideMessageCircleQuestion, 
    LucideLifeBuoy
  ],
  template: `
    <div class="bg-surface min-h-screen" *ngIf="page()">
      <section class="border-b border-hairline bg-surface-alt py-20">
        <div class="container-page max-w-3xl">
          <p class="text-[11px] font-semibold uppercase tracking-[0.25em] text-brand">{{ content()?.hero.t('eyebrow') }}</p>
          <div class="mt-4 flex items-center gap-4">
            <span class="grid h-12 w-12 place-items-center rounded-2xl bg-brand/10">
              <ng-container [ngSwitch]="page()?.icon">
                <svg lucideTruck *ngSwitchCase="'truck'" class="h-6 w-6 text-brand" stroke-width="1.75"></svg>
                <svg lucideRefreshCcw *ngSwitchCase="'refresh-ccw'" class="h-6 w-6 text-brand" stroke-width="1.75"></svg>
                <svg lucideMessageCircleQuestion *ngSwitchCase="'message-circle-question'" class="h-6 w-6 text-brand" stroke-width="1.75"></svg>
                <svg lucideLifeBuoy *ngSwitchCase="'life-buoy'" class="h-6 w-6 text-brand" stroke-width="1.75"></svg>
              </ng-container>
            </span>
            <h1 class="text-4xl font-extrabold tracking-[-0.02em] md:text-5xl">{{ content()?.hero.t('heading') }}</h1>
          </div>
          <p class="mt-4 text-lg text-muted-foreground">{{ content()?.hero.t('body') }}</p>
        </div>
      </section>

      <section *ngIf="content()?.details.visible" class="container-page max-w-3xl py-14">
        <div class="space-y-8">
          <div *ngFor="let s of content()?.cards" class="rounded-2xl border border-hairline bg-white p-7">
            <h2 class="text-lg font-extrabold tracking-[-0.01em]">{{ s.heading }}</h2>
            <p class="mt-2.5 text-sm leading-relaxed text-muted-foreground">{{ s.body }}</p>
          </div>
        </div>

        <div *ngIf="content()?.actions.visible" class="mt-10 flex flex-wrap items-center gap-3">
          <a
            [routerLink]="content()?.actions.t('contactLink')"
            class="rounded-full bg-brand px-6 py-3 text-sm font-semibold text-brand-foreground transition-colors hover:bg-brand-deep"
          >
            {{ content()?.actions.t('contactLabel') }}
          </a>
          <a
            [routerLink]="content()?.actions.t('browseLink')"
            class="rounded-full border border-ink px-6 py-3 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
          >
            {{ content()?.actions.t('browseLabel') }}
          </a>
        </div>
      </section>
    </div>
  `
})
export class SupportComponent {
  route = inject(ActivatedRoute);
  router = inject(Router);
  cms = inject(CmsService);

  slug = toSignal(this.route.paramMap.pipe(map(params => params.get('page'))));

  content = computed(() => {
    const page = this.page();
    if (!page) return undefined;

    const content = this.cms.getPageSections(page.slug);
    const detailSection = page.slug === 'faqs' ? 'questions' : page.slug === 'help' ? 'channels' : 'information';
    const actionsSection = page.slug === 'faqs' || page.slug === 'help' ? 'cta' : 'actions';
    const details = content.get(detailSection);

    return {
      hero: content.get('hero'),
      details,
      actions: content.get(actionsSection),
      cards: details.cards((fields) => ({
        heading: fields['title'] || '',
        body: fields['body'] || '',
      })),
    };
  });
  
  page = computed(() => {
    const s = this.slug();
    if (!s) return undefined;
    if (s === 'affiliate') {
      this.router.navigate(['/distributor'], { queryParams: { tab: 'affiliate' } });
      return undefined;
    }
    const def = PAGES.find((p) => p.id === s);
    if (!def) {
      this.router.navigate(['/home']);
      return undefined;
    }
    return {
      slug: def.id,
      title: def.name,
      icon: PAGE_ICONS[s] || '',
    };
  });
}
