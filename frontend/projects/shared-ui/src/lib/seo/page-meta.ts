// Framework-free route → document title/description table for the shopper site.

export const SITE_NAME = 'Nigson';
/** Default description: the homepage hero copy. */
export const DEFAULT_DESCRIPTION = 'Smart technology, essential accessories and everyday products designed for the way you live. Phone accessories, power solutions and FMCG delivered across Nigeria.';

export interface PageMeta { title: string; description: string; noindex?: boolean }

const SUPPORT: Record<string, string> = { shipping: 'Shipping and delivery', returns: 'Returns and refunds', faqs: 'FAQs', help: 'Help centre', warranty: 'Warranty' };

const EXACT: Record<string, [string, string?]> = {
  '/': ['Phone accessories, power solutions & FMCG'],
  '/products': ['Shop all products', 'Browse Nigson phone accessories, chargers, cables, earbuds, power banks and everyday essentials.'],
  '/search': ['Search products'],
  '/cart': ['Your cart'],
  '/checkout': ['Checkout'],
  '/checkout/success': ['Order confirmed'],
  '/quote': ['Request a quote', 'Request wholesale pricing for bulk Nigson orders.'],
  '/about': ['About us'],
  '/contact': ['Contact us', 'Get in touch with Nigson by phone, email or WhatsApp.'],
  '/careers': ['Careers'],
  '/distributor': ['Become a distributor', 'Apply to become a Nigson distributor.'],
  '/affiliate': ['Affiliate programme'],
  '/blog': ['Insights'],
  '/insights': ['Insights'],
  '/auth/login': ['Sign in'],
  '/auth/signup': ['Create an account'],
  '/auth/forgot-password': ['Reset your password'],
  '/auth/reset-password': ['Reset your password'],
};

/** Title and description for a path; product pages refine theirs once the product loads. */
export function pageMeta(url: string): PageMeta {
  const path = (url.split(/[?#]/)[0] || '/').replace(/\/+$/, '') || '/';
  const exact = EXACT[path];
  if (exact) return meta(exact[0], exact[1], path === '/');
  const [, first, second] = path.split('/');
  if (first === 'products' && second) return meta('Product');
  if ((first === 'blog' || first === 'insights') && second) return meta('Insights');
  if (first === 'support') return meta(SUPPORT[second] ?? 'Help and support');
  if (first === 'account') return meta('My account');
  if (first === 'admin') return meta('Admin');
  return { ...meta('Page not found'), noindex: true };
}

export function documentTitle(title: string, home = false): string {
  return home ? `${SITE_NAME} | ${title}` : `${title} | ${SITE_NAME}`;
}

function meta(title: string, description?: string, home = false): PageMeta {
  return { title: documentTitle(title, home), description: description ?? DEFAULT_DESCRIPTION };
}

/** Trims text to a meta-description length on a word boundary. */
export function summary(text: string | null | undefined, max = 160): string {
  const clean = (text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, clean.lastIndexOf(' ', max - 1) > 80 ? clean.lastIndexOf(' ', max - 1) : max - 1).replace(/[,.;:\s]+$/, '') + '…';
}
