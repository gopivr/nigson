import { Component, computed, Input, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AnalyticsService, CmsService, MarketingService, SessionService } from 'shared-ui';

export interface FooterLink {
  label: string;
  to?: string;
  queryParams?: Record<string, string>;
  fragment?: string;
  href?: string;
}

export interface FooterColumn {
  heading: string;
  links: FooterLink[];
}

/**
 * Footer content saved before the dedicated listings existed pointed "New Arrivals" and
 * "Best Sellers" at plain /products (or home anchors), so they collapsed into "All Products".
 * Send those legacy destinations to the filtered listings; any other saved link is kept as is.
 */
export function legacyShopLink(label: string, destination: string): string {
  const legacy = ['', '/', '/products', '#new-arrivals', '/#new-arrivals', '#best-sellers', '/#best-sellers'];
  if (!legacy.includes(destination.trim())) return destination;
  switch (label.trim().toLowerCase()) {
    case 'new arrivals': return '/products?view=new';
    case 'best sellers': return '/products?sort=bestselling';
    default: return destination;
  }
}

@Component({
  selector: 'app-footer',
  standalone: true,
  imports: [CommonModule, RouterLink, FormsModule],
  templateUrl: './footer.html',
  styleUrls: ['./footer.css']
})
export class FooterComponent {
  @Input() compactTop = false;
  cms = inject(CmsService);
  private page = this.cms.getPageSections('home');
  footer = computed(() => this.page.get('footer'));
  private router = inject(Router);
  private session = inject(SessionService);
  readonly analytics = inject(AnalyticsService, { optional: true });
  /** Approved partners see their dashboard instead of the partner application links. */
  footerColumns = computed(() => {
    const partner = this.session.partnerHome();
    const columns = this.cmsColumns();
    if (!partner) return columns;
    let replaced = false;
    return columns.map(column => ({
      ...column,
      links: column.links.flatMap(link => {
        if (link.to !== '/distributor') return [link];
        if (replaced) return [];
        replaced = true;
        return [{ label: partner.label, to: partner.path }];
      }),
    }));
  });
  private cmsColumns = computed(() => {
    const columns: FooterColumn[] = [];
    const byHeading = new Map<string, FooterColumn>();
    const items = this.footer().cards((fields) => ({
      heading: fields['group'] || '',
      label: fields['label'] || '',
      destination: legacyShopLink(fields['label'] || '', fields['link'] || '/'),
    })).filter(item => !(item.heading.trim().toLowerCase() === 'shop' && ['deals', 'categories'].includes(item.label.trim().toLowerCase())));

    for (const item of items) {
      if (!item.heading.trim() || !item.label.trim()) continue;
      let column = byHeading.get(item.heading);
      if (!column) {
        column = { heading: item.heading, links: [] };
        byHeading.set(item.heading, column);
        columns.push(column);
      }

      if (/^(https?:|mailto:|tel:)/i.test(item.destination)) {
        column.links.push({ label: item.label, href: item.destination });
      } else {
        const tree = this.router.parseUrl(item.destination.startsWith('/') ? item.destination : '/' + item.destination);
        const segments = tree.root.children['primary']?.segments.map(segment => segment.path) ?? [];
        column.links.push({
          label: item.label,
          to: '/' + segments.join('/'),
          queryParams: tree.queryParams,
          fragment: tree.fragment || undefined,
        });
      }
    }

    // Do not render several labels that all point to the exact same place.
    // Keep distinct fragments/query destinations because those are meaningful.
    return columns.map(column => {
      const seen = new Set<string>();
      return {
        ...column,
        links: column.links.filter(link => {
          const key = JSON.stringify([link.to || '', link.href || '', link.fragment || '', link.queryParams || {}]);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      };
    });
  });
  marketingSvc = inject(MarketingService);

  newsletterEmail = '';
  subscribing = signal(false);
  subscribed = signal(false);
  subscribeError = signal<string | null>(null);

  onSubscribe(event: Event) {
    event.preventDefault();
    if (!this.newsletterEmail || !this.newsletterEmail.includes('@')) {
      this.subscribeError.set('Please enter a valid email address.');
      return;
    }

    this.subscribing.set(true);
    this.subscribeError.set(null);

    this.marketingSvc.subscribeNewsletter(this.newsletterEmail.trim()).subscribe({
      next: (ok) => {
        this.subscribing.set(false);
        this.subscribed.set(true);
        this.newsletterEmail = '';
      },
      error: () => {
        this.subscribing.set(false);
        this.subscribeError.set('Subscription failed. Please try again.');
      }
    });
  }
  
  readonly currentYear = new Date().getFullYear();

  scrollToTop() {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }

  readonly COLUMNS: FooterColumn[] = [
    {
      heading: "Get to Know Us",
      links: [
        { label: "About", to: "/about" },
        { label: "Insights", to: "/insights" },
        { label: "Careers", to: "/careers" },
      ],
    },
    {
      heading: "Shop",
      links: [
        { label: "All Products", to: "/products" },
        { label: "New Arrivals", to: "/products", queryParams: { view: 'new' } },
        { label: "Best Sellers", to: "/products", queryParams: { sort: 'bestselling' } },
        { label: "Categories", to: "/", fragment: "categories" },
      ],
    },
    {
      heading: "Customer",
      links: [
        { label: "My Account", to: "/account" },
        { label: "Orders", to: "/account/orders" },
        { label: "Shipping", to: "/support/shipping" },
        { label: "Returns", to: "/support/returns" },
      ],
    },
    {
      heading: "Business",
      links: [
        { label: "Wholesale", to: "/distributor", queryParams: { tab: 'wholesaler' } },
        { label: "Become a Partner", to: "/distributor", queryParams: { tab: 'distributor' } },
        { label: "Become an Affiliate", to: "/distributor", queryParams: { tab: 'affiliate' } },
        { label: "Request a Quote", to: "/quote" },
      ],
    },
    {
      heading: "Support",
      links: [
        { label: "Contact Us", to: "/contact" },
        { label: "WhatsApp", href: "https://wa.me/2348073467809" },
        { label: "FAQs", to: "/support/faqs" },
        { label: "Help Center", to: "/support/help" },
      ],
    },
  ];
}
