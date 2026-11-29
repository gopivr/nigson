import type { PageDef } from '../cms-page.model';
import { homePage } from './home';
import { aboutPage } from './about';
import { insightsPage } from './insights';
import { shippingPage } from './shipping';
import { returnsPage } from './returns';
import { quotePage } from './quote';
import { faqsPage } from './faqs';
import { helpPage } from './help';
import { contactPage } from './contact';
import { distributorPage } from './distributor';
import { careersPage } from './careers';

export const PAGES: PageDef[] = [
  homePage,
  aboutPage,
  insightsPage,
  shippingPage,
  returnsPage,
  quotePage,
  faqsPage,
  helpPage,
  contactPage,
  distributorPage,
  careersPage
];

export const pageDef = (id: string) => PAGES.find((page) => page.id === id);
export const sectionDef = (pageId: string, sectionId: string) => pageDef(pageId)?.sections.find((section) => section.id === sectionId);
