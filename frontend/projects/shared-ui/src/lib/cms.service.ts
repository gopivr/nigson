import { Injectable, signal, computed, inject, NgZone } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, switchMap, map, catchError, tap, defer, throwError, finalize, forkJoin } from 'rxjs';
import { SessionService } from './session.service';















/* ---------------------------------- types --------------------------------- */
/**
 * Backend Content DTOs (API-076, API-079 to API-082 - TASK-62, TASK-63)
 */
export interface ContentDTO {
  id: string;
  type: string;
  slug: string;
  locale: string;
  revision: number;
  title: string;
  body: {
    schemaVersion: number;
    blocks: any[];
  };
  metadata: {
    metaTitle: string;
    metaDescription: string;
    keywords?: string[];
  };
  publishedAt: string;
}

export interface ContentRevisionEdit {
  title: string;
  body: {
    schemaVersion: 1;
    blocks: any[];
  };
  metadata: {
    metaTitle: string;
    metaDescription: string;
    keywords?: string[];
  };
}


export type FieldType = "text" | "textarea" | "image" | "link";
export type FieldDef = { key: string; label: string; type: FieldType };

export type SectionDef = {
  id: string;
  title: string;
  note?: string;
  fields: FieldDef[];
  defaults: Record<string, string>;
  cardsLabel?: string;
  cardFields?: FieldDef[];
  defaultCards?: Record<string, string>[];
};

export type PageDef = { id: string; name: string; path: string; sections: SectionDef[] };

export type CmsCard = { id: string; fields: Record<string, string> };
export type SectionContent = { id: string; visible: boolean; fields: Record<string, string>; cards: CmsCard[] };
export type PageContent = { id: string; status: "Published" | "Draft"; updatedAt: string; sections: SectionContent[] };

/* -------------------------------- field kits ------------------------------- */

const F = {
  eyebrow: { key: "eyebrow", label: "Eyebrow", type: "text" } as FieldDef,
  heading: { key: "heading", label: "Heading", type: "text" } as FieldDef,
  body: { key: "body", label: "Description", type: "textarea" } as FieldDef,
  image: { key: "image", label: "Image", type: "image" } as FieldDef,
  btnLabel: { key: "btnLabel", label: "Button label", type: "text" } as FieldDef,
  btnLink: { key: "btnLink", label: "Button link", type: "link" } as FieldDef,
};

const cardTitleBody: FieldDef[] = [
  { key: "title", label: "Title", type: "text" },
  { key: "body", label: "Description", type: "textarea" },
];

/* --------------------------------- schemas -------------------------------- */

export const PAGES: PageDef[] = [
  {
    id: "home",
    name: "Home",
    path: "/",
    sections: [
      {
        id: "siteHeader",
        title: "Site header & navigation",
        fields: [
          { key: "searchPlaceholder", label: "Search placeholder", type: "text" },
          { key: "searchButtonLabel", label: "Search button label", type: "text" },
          { key: "shopLabel", label: "Shop link label", type: "text" },
          { key: "shopLink", label: "Shop link destination", type: "link" },
          { key: "partnerLabel", label: "Partner link label", type: "text" },
          { key: "partnerLink", label: "Partner link destination", type: "link" },
        ],
        defaults: {
          searchPlaceholder: "Search products, SKUs, or categories...",
          searchButtonLabel: "Search",
          shopLabel: "Shop",
          shopLink: "/products",
          partnerLabel: "Become a Partner",
          partnerLink: "/distributor",
        },
        cardsLabel: "Mobile menu links",
        cardFields: [
          { key: "label", label: "Link label", type: "text" },
          { key: "link", label: "Link destination", type: "link" },
        ],
        defaultCards: [
          { label: "Shop", link: "/products" },
          { label: "Categories", link: "/products" },
          { label: "New Arrivals", link: "/products" },
          { label: "Best Sellers", link: "/products" },
          { label: "Wholesale", link: "/distributor?tab=wholesaler" },
          { label: "Become a Partner", link: "/distributor" },
        ],
      },
      {
        id: "hero",
        title: "Hero",
        note: "Main homepage hero banner — full-height split layout.",
        fields: [
          { key: "badge", label: "Badge / Eyebrow text", type: "text" },
          { key: "heading", label: "Heading (Line 1)", type: "text" },
          { key: "headingAccent", label: "Heading (Accent / Line 2)", type: "text" },
          { key: "image", label: "Hero image", type: "image" },
          { key: "imageAlt", label: "Hero image alt text", type: "text" },
          F.body,
          { key: "btn1Label", label: "Button 1 label", type: "text" },
          { key: "btn1Link", label: "Button 1 link", type: "link" },
          { key: "btn2Label", label: "Button 2 label", type: "text" },
          { key: "btn2Link", label: "Button 2 link", type: "link" },
        ],
        defaults: {
          badge: "Nigson",
          heading: "POWER YOUR",
          headingAccent: "EVERYDAY.",
          image: "/assets/home-hero.png",
          imageAlt: "Nigson power banks, chargers, earbuds and cables",
          body: "Smart technology, essential accessories and everyday products designed for the way you live.",
          btn1Label: "Shop Now",
          btn1Link: "/products",
          btn2Label: "Explore Products",
          btn2Link: "/products",
        },
      },
      {
        id: "newArrivals",
        title: "New Arrivals",
        note: "Full-width editorial section below the hero.",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Heading", type: "text" },
          { key: "subtitle", label: "Subtitle", type: "textarea" },
          { key: "image", label: "Section image", type: "image" },
          { key: "imageAlt", label: "Image alt text", type: "text" },
          { key: "btnLabel", label: "Link label", type: "text" },
          { key: "btnLink", label: "Link destination", type: "link" },
        ],
        defaults: {
          eyebrow: "New Arrival",
          heading: "MADE FOR EVERY DAY.",
          subtitle: "Thoughtfully selected technology and accessories that combine everyday usefulness with modern design.",
          image: "/assets/home-new-arrivals.png",
          imageAlt: "Nigson everyday essentials: power banks, chargers, earbuds, cables and home accessories",
          btnLabel: "Explore New Arrivals",
          btnLink: "/products",
        },
      },
      {
        id: "categoryShowcase",
        title: "Category Showcase",
        note: "Alternating full-width image + text blocks, one per category. Each card is one block.",
        fields: [{ key: "linkLabel", label: "Category link label", type: "text" }],
        defaults: { linkLabel: "View Category" },
        cardsLabel: "Category blocks",
        cardFields: [
          { key: "label", label: "Eyebrow label", type: "text" },
          { key: "title", label: "Heading", type: "text" },
          { key: "description", label: "Description", type: "textarea" },
          { key: "filter", label: "Category filter (for /products?category=)", type: "text" },
          { key: "image", label: "Image path", type: "image" },
        ],
        defaultCards: [
          { label: "Audio", title: "Sound that moves with you.", description: "Immersive listening, made effortless.", filter: "Earbuds", image: "/assets/home-category-audio.png" },
          { label: "Power", title: "Ready when you need it.", description: "Dependable portable power for every day.", filter: "Power Banks", image: "/assets/home-category-power.png" },
          { label: "Charging", title: "Fast power. Less waiting.", description: "Compact chargers and cables built to keep up.", filter: "Chargers", image: "/assets/home-category-charging.png" },
          { label: "Mobile Accessories", title: "Made for your mobile life.", description: "The useful details that make every device better.", filter: "Cables", image: "/assets/home-category-mobile-accessories.png" },
          { label: "Car Accessories", title: "Upgrade every drive.", description: "Smarter essentials for the road ahead.", filter: "Power and Accessories", image: "/assets/home-category-car-accessories.png" },
          { label: "Home & Power", title: "Everyday power, simplified.", description: "Reliable essentials for a more connected home.", filter: "Extension Sockets", image: "/assets/nigson-hero-products.jpg" },
          { label: "FMCG", title: "The everyday, considered.", description: "Useful products selected for modern routines.", filter: "FMCG", image: "/assets/home-category-fmcg.png" },
        ],
      },
      {
        id: "lifestylePanels",
        title: "Lifestyle Panels",
        note: "Two large full-bleed image panels shown after the Charging category block.",
        fields: [],
        defaults: {},
        cardsLabel: "Panels",
        cardFields: [
          { key: "title", label: "Heading", type: "text" },
          { key: "text", label: "Body text", type: "textarea" },
          { key: "image", label: "Image path", type: "image" },
          { key: "alt", label: "Image alt text", type: "text" },
          { key: "btnLabel", label: "Button label", type: "text" },
          { key: "btnLink", label: "Button link", type: "link" },
        ],
        defaultCards: [
          { title: "YOUR WORLD. YOUR SOUND.", text: "Turn everyday moments into your own soundtrack.", image: "/assets/nigson-lifestyle-sound.jpg", alt: "Person relaxing with Nigson wireless headphones", btnLabel: "SHOP NOW", btnLink: "#best-sellers" },
          { title: "POWER YOUR WORKDAY.", text: "Stay connected, charged and ready for what comes next.", image: "/assets/nigson-lifestyle-work.jpg", alt: "Person working with a Nigson power bank", btnLabel: "SHOP NOW", btnLink: "#best-sellers" },
        ],
      },
      {
        id: "bestSellers",
        title: "Best Sellers",
        note: "Grid of deal products customers keep coming back for.",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Heading", type: "text" },
        ],
        defaults: {
          eyebrow: "Customer Favourites",
          heading: "THE PRODUCTS PEOPLE COME BACK FOR.",
        },
      },
      {
        id: "wholesale",
        title: "Nigson Wholesale",
        note: "Dark full-width split banner for wholesale/business customers.",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Heading", type: "text" },
          { key: "body", label: "Body text", type: "textarea" },
          { key: "image", label: "Section image", type: "image" },
          { key: "imageAlt", label: "Image alt text", type: "text" },
          { key: "btn1Label", label: "Button 1 label", type: "text" },
          { key: "btn1Link", label: "Button 1 link", type: "link" },
          { key: "btn2Label", label: "Button 2 label (optional)", type: "text" },
          { key: "btn2Link", label: "Button 2 link", type: "link" },
        ],
        defaults: {
          eyebrow: "NIGSON WHOLESALE",
          heading: "BUY MORE. BUILD MORE.",
          body: "Special pricing and dependable supply for retailers, businesses and bulk buyers.",
          image: "/assets/nigson-wholesale.jpg",
          imageAlt: "Nigson wholesale product selection",
          btn1Label: "SHOP WHOLESALE",
          btn1Link: "/distributor",
          btn2Label: "REQUEST A QUOTE",
          btn2Link: "/quote",
        },
      },
      {
        id: "distributorCta",
        title: "Become a Partner",
        note: "Light-background split section for partner/distributor CTA.",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Heading", type: "text" },
          { key: "body", label: "Body text", type: "textarea" },
          { key: "image", label: "Section image", type: "image" },
          { key: "imageAlt", label: "Image alt text", type: "text" },
          { key: "btnLabel", label: "Button label", type: "text" },
          { key: "btnLink", label: "Button link", type: "link" },
        ],
        defaults: {
          eyebrow: "PARTNERSHIP",
          heading: "BECOME A NIGSON PARTNER.",
          body: "Grow your business with Nigson through reliable products, dependable supply and long-term partnership.",
          image: "/assets/nigson-lifestyle-work.jpg",
          imageAlt: "Working with Nigson as a business partner",
          btnLabel: "BECOME A PARTNER",
          btnLink: "/distributor",
        },
        cardsLabel: "Benefit tags",
        cardFields: [{ key: "title", label: "Benefit", type: "text" }],
        defaultCards: [
          { title: "Exclusive Pricing" },
          { title: "Marketing Support" },
          { title: "Reliable Supply" },
          { title: "Dedicated Sales Team" },
        ],
      },
      {
        id: "serviceBenefits",
        title: "Service Benefits",
        note: "4-column benefits strip — icons are fixed, titles and descriptions are editable.",
        fields: [
          { key: "heading", label: "Section heading", type: "text" },
        ],
        defaults: {
          heading: "BUILT AROUND YOUR EVERYDAY.",
        },
        cardsLabel: "Benefits (exactly 4)",
        cardFields: [
          { key: "title", label: "Benefit title", type: "text" },
          { key: "desc", label: "Description", type: "text" },
        ],
        defaultCards: [
          { title: "Fast & Reliable Delivery", desc: "Across Nigeria, with care." },
          { title: "Secure Payments", desc: "Protected at every step." },
          { title: "Easy Returns", desc: "Simple, straightforward support." },
          { title: "Customer Support", desc: "Real help when you need it." },
        ],
      },
      {
        id: "testimonials",
        title: "Testimonials",
        note: "Customer testimonials shown as quote cards.",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Heading", type: "text" },
        ],
        defaults: {
          eyebrow: "TESTIMONIALS",
          heading: "Trusted by the people who move Nigerian retail.",
        },
        cardsLabel: "Testimonials",
        cardFields: [
          { key: "quote", label: "Quote", type: "textarea" },
          { key: "name", label: "Name", type: "text" },
          { key: "role", label: "Role / Company", type: "text" },
        ],
        defaultCards: [
          { quote: "Nigson has been our go-to for phone accessories for over 6 years. Consistent stock, honest pricing — they simply deliver.", name: "Chidi O.", role: "Onitsha Wholesaler" },
          { quote: "Their turnaround on large orders is unmatched. Their logistics simply works, and we haven't had a stock issue in years.", name: "Amaka N.", role: "Supermarket Chain Buyer" },
          { quote: "Quality is genuine and predictable. That's rare in this market — and it's why our shelves keep moving.", name: "Bola A.", role: "Retail Chain Manager" },
        ],
      },
      {
        id: "home_seo",
        title: "Discover Nigson (SEO)",
        note: "Large centred CTA / SEO section near the bottom.",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Heading", type: "text" },
          { key: "body", label: "Body", type: "textarea" },
          { key: "btnLabel", label: "Button label", type: "text" },
          { key: "btnLink", label: "Button link", type: "link" },
        ],
        defaults: {
          eyebrow: "Discover Nigson",
          heading: "GOOD PRODUCTS. SIMPLER CHOICES.",
          body: "Discover technology, accessories and everyday essentials selected for modern living.",
          btnLabel: "Shop Nigson",
          btnLink: "/products",
        },
      },
      {
        id: "featuredCarousel",
        title: "Featured Carousel",
        note: "Auto-advancing draggable carousel at the bottom of the home page. Each card is one slide.",
        fields: [],
        defaults: {},
        cardsLabel: "Slides",
        cardFields: [
          { key: "kicker", label: "Kicker (small top text)", type: "text" },
          { key: "title", label: "Slide heading", type: "text" },
          { key: "desc", label: "Description", type: "textarea" },
          { key: "cta", label: "Button label", type: "text" },
          { key: "link", label: "Button link", type: "link" },
          { key: "category", label: "Category filter (for /products?category=)", type: "text" },
          { key: "tone", label: "Colour tone (dark / light)", type: "text" },
          { key: "image", label: "Background image path", type: "image" },
        ],
        defaultCards: [
          { kicker: "Nigson Audio", title: "SOUND. SIMPLIFIED.", desc: "Wireless audio made for every moment.", cta: "Shop Audio", link: "/products", category: "Earbuds", tone: "dark", image: "/assets/nigson-audio.jpg" },
          { kicker: "Nigson Power", title: "POWER YOUR EVERYDAY.", desc: "Reliable charging essentials, wherever you go.", cta: "Shop Power", link: "/products", category: "Power Banks", tone: "light", image: "/assets/nigson-power.jpg" },
          { kicker: "Mobile Essentials", title: "READY FOR EVERY DAY.", desc: "Smart accessories designed around your devices.", cta: "Explore Accessories", link: "/products", category: "Cables", tone: "light", image: "/assets/nigson-hero-products.jpg" },
          { kicker: "Nigson Deals", title: "MORE VALUE. LESS WAITING.", desc: "Discover limited-time offers across Nigson.", cta: "View Deals", link: "/products", category: "", tone: "dark", image: "/assets/nigson-wholesale.jpg" },
        ],
      },
      {
        id: "footer",
        title: "Footer",
        note: "Site-wide footer navigation and company information.",
        fields: [
          { key: "tagline", label: "Tagline", type: "textarea" },
          { key: "copyright", label: "Copyright line (including © and year)", type: "text" },
          { key: "motto", label: "Footer motto", type: "text" },
          { key: "credit", label: "Developer credit", type: "text" },
          { key: "creditLink", label: "Developer credit link", type: "link" },
          { key: "instagramLink", label: "Instagram link", type: "link" },
          { key: "facebookLink", label: "Facebook link", type: "link" },
          { key: "youtubeLink", label: "YouTube link", type: "link" },
          { key: "tiktokLink", label: "TikTok link", type: "link" },
        ],
        cardsLabel: "Footer navigation links",
        cardFields: [
          { key: "group", label: "Column heading", type: "text" },
          { key: "label", label: "Link label", type: "text" },
          { key: "link", label: "Link destination", type: "link" },
        ],
        defaultCards: [
          { group: "Get to Know Us", label: "About", link: "/about" },
          { group: "Get to Know Us", label: "Insights", link: "/insights" },
          { group: "Get to Know Us", label: "Careers", link: "/careers" },
          { group: "Shop", label: "All Products", link: "/products" },
          { group: "Shop", label: "Deals", link: "/products" },
          { group: "Shop", label: "New Arrivals", link: "/products" },
          { group: "Shop", label: "Best Sellers", link: "/products" },
          { group: "Shop", label: "Categories", link: "/products" },
          { group: "Customer", label: "My Account", link: "/account" },
          { group: "Customer", label: "Orders", link: "/account/orders" },
          { group: "Customer", label: "Shipping", link: "/support/shipping" },
          { group: "Customer", label: "Returns", link: "/support/returns" },
          { group: "Business", label: "Wholesale", link: "/distributor?tab=wholesaler" },
          { group: "Business", label: "Become a Partner", link: "/distributor?tab=distributor" },
          { group: "Business", label: "Become an Affiliate", link: "/distributor?tab=affiliate" },
          { group: "Business", label: "Request a Quote", link: "/quote" },
          { group: "Support", label: "Contact Us", link: "/contact" },
          { group: "Support", label: "WhatsApp", link: "https://wa.me/2348073467809" },
          { group: "Support", label: "FAQs", link: "/support/faqs" },
          { group: "Support", label: "Help Center", link: "/support/help" },
        ],
        defaults: {
          tagline: "Building Value. Delivering Excellence. Creating Lasting Impact.",
          copyright: "© " + new Date().getFullYear() + " Nigson Group of Companies. All rights reserved.",
          motto: "Innovation • Quality • Trust",
          credit: "Develop & Design By Techxplorers Pvt. Ltd",
          creditLink: "https://techxplorers.in/",
          instagramLink: "https://tinyurl.com/nigson-instagram",
          facebookLink: "https://tinyurl.com/nigson-facebook",
          youtubeLink: "https://tinyurl.com/Nigson-youtube",
          tiktokLink: "https://tinyurl.com/nigson-tiktok",
          navigationVersion: "1",
        },
      },
    ],
  },

  {
    id: "about",
    name: "About",
    path: "/about",
    sections: [
      {
        id: "hero",
        title: "Hero",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "About Nigson Group",
          heading: "A three-decade Nigerian legacy, built for the next generation.",
          body: "Founded by the late Chief Ignatius Nwabueze Odunukwe, Nigson has grown from a modest trading business into a diversified enterprise spanning importation, distribution, consumer products and real estate.",
        },
      },
      {
        id: "story",
        title: "Company story",
        fields: [
          { key: "p1", label: "Paragraph 1", type: "textarea" },
          { key: "p2", label: "Paragraph 2", type: "textarea" },
          { key: "p3", label: "Paragraph 3", type: "textarea" },
          { key: "smartEyebrow", label: "Side card eyebrow", type: "text" },
          { key: "smartTitle", label: "Side card title", type: "text" },
        ],
        defaults: {
          p1: "Nigson Imports and Investment Company Limited is a proudly Nigerian-owned enterprise with a rich legacy spanning over three decades. From a modest spare parts business, the company steadily expanded into personal care under the Zarina brand, household goods, FMCG, mobile technology accessories and energy solutions.",
          p2: "Following the passing of its founder in 2019, the business entered a new chapter under the leadership of Miss Ijeoma Odunukwe. It was restructured into two complementary subsidiaries: Nigson Imports & Investment Company Limited and Nigson Properties Limited — reflecting a broader vision for diversification, innovation and long-term growth.",
          p3: "Today, Nigson stands as a symbol of resilience, growth and generational continuity — committed to strengthening its presence across Nigeria, expanding throughout Africa, and positioning itself as a globally recognized Nigerian enterprise.",
          smartEyebrow: "Think Nigson. Think",
          smartTitle: "S.M.A.R.T",
        },
        cardsLabel: "S.M.A.R.T lines",
        cardFields: [{ key: "title", label: "Line", type: "text" }],
        defaultCards: [
          { title: "S — Service Excellence" },
          { title: "M — Market Leadership" },
          { title: "A — Accountability" },
          { title: "R — Reliability" },
          { title: "T — Technology & Innovation" },
        ],
      },
      {
        id: "mission",
        title: "Purpose / Vision / Mission",
        fields: [],
        defaults: {},
        cardsLabel: "Statements",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Our Purpose", body: "To enrich lives and create lasting value by delivering quality products, services and innovative solutions that meet the everyday needs of individuals, families and businesses." },
          { title: "Our Vision", body: "To become a leading diversified enterprise in Nigeria and Africa — delivering innovative products, premium real estate and exceptional services for generations to come." },
          { title: "Our Mission", body: "To provide high-quality products, world-class real estate developments and customer-centric services through innovation, professionalism and operational excellence." },
        ],
      },
      {
        id: "journey",
        title: "Our Journey (timeline)",
        fields: [F.eyebrow, F.heading],
        defaults: { eyebrow: "Our Journey", heading: "Three decades. One promise, kept." },
        cardsLabel: "Milestones",
        cardFields: [
          { key: "year", label: "Year", type: "text" },
          { key: "title", label: "Title", type: "text" },
          { key: "body", label: "Description", type: "textarea" },
        ],
        defaultCards: [
          { year: "1993", title: "Founded in Lagos", body: "Chief Ignatius Nwabueze Odunukwe founds Nigson as a modest spare-parts trading business." },
          { year: "2005", title: "Nationwide distribution", body: "Expansion into personal care under the Zarina brand and household goods, reaching dealers across Nigeria." },
          { year: "2014", title: "Mobile & power solutions", body: "Nigson enters the phone accessories and energy solutions market with premium imports." },
          { year: "2019", title: "Second-generation leadership", body: "Following the founder's passing, the group is restructured under Miss Ijeoma Odunukwe into two subsidiaries." },
          { year: "2022", title: "Nigson Properties launched", body: "Landmark residential developments across Lekki, Ologolo and Ikoyi begin delivery." },
          { year: "2026", title: "Pan-African expansion", body: "The group scales operations and positions Nigson as a globally recognised Nigerian enterprise." },
        ],
      },
      {
        id: "values",
        title: "Core Values",
        fields: [F.eyebrow, F.heading],
        defaults: { eyebrow: "Core Values", heading: "The principles behind every decision." },
        cardsLabel: "Values",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Professionalism", body: "Best-in-class standards, sound judgement and ethics." },
          { title: "Excellence", body: "Exceptional, uncommon, superior services and results." },
          { title: "Trust", body: "We remain trustworthy — every promise is fulfilled." },
          { title: "Integrity", body: "Our word is our bond. We live up to our commitments." },
          { title: "Value-driven", body: "We relentlessly seek new ways to create and deliver value." },
          { title: "Empathy", body: "We address the real pain points of the clients we serve." },
          { title: "Resilience", body: "Flexible and committed to co-creating solutions." },
        ],
      },
      {
        id: "leadership",
        title: "Leadership / Directors",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Leadership / Directors",
          heading: "Meet the team.",
          body: "A dynamic team of second-generation leaders committed to preserving the founder's legacy while driving innovation and growth.",
        },
        cardsLabel: "Members",
        cardFields: [
          { key: "name", label: "Name", type: "text" },
          { key: "role", label: "Position", type: "text" },
          { key: "bio", label: "Description", type: "textarea" },
          { key: "image", label: "Photo", type: "image" },
        ],
        defaultCards: [
          { name: "Miss Ijeoma Odunukwe", role: "Managing Director & Chief Executive Officer", bio: "Provides strategic leadership across the Group's corporate growth, business development, investments and organizational transformation. Lagos Business School OMP alumna and member of the Institute of Directors.", image: "/assets/Ijeoma_odunukwe_img.jpeg" },
          { name: "Miss Nkem Odunukwe", role: "Director, Imports & Investments", bio: "Leads importation, sourcing, procurement and distribution. Babcock University graduate and Lagos Business School OMP alumna focused on strategic sourcing and supply chain excellence.", image: "/assets/Nkem_Odunukwe.jpeg" },
          { name: "Diana Odunukwe", role: "Director, Properties", bio: "", image: "" },
          { name: "Odinaka Odunukwe", role: "Director, Operations / Properties", bio: "Directs Nigson Properties — acquisition, development, sales strategy and portfolio expansion. B.Sc Pan-Atlantic University; Certified Real Estate Financial Modeling & Investment Analysis Professional.", image: "/assets/Odinaka_Odunukweimg.jpeg" },
        ],
      },
      {
        id: "management",
        title: "Management Team",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: { eyebrow: "Management Team", heading: "Management Team.", body: "" },
        cardsLabel: "Members",
        cardFields: [
          { key: "name", label: "Name", type: "text" },
          { key: "role", label: "Position", type: "text" },
          { key: "bio", label: "Description", type: "textarea" },
          { key: "image", label: "Photo", type: "image" },
        ],
        defaultCards: [
          { name: "Taiwo Olubunmi Kobamije", role: "Group Head, Finance & Accounts", bio: "Provides strategic financial leadership across Nigson Group, overseeing financial planning, governance, reporting, and financial performance to support sustainable growth.", image: "/assets/taiwo-olubunmi-kobamije.png" },
          { name: "Fatai Damilola Balogun", role: "Head, Human Resources Management", bio: "Leads Nigson Group's human capital strategy, talent development, workforce planning, and organizational culture to build high-performing teams.", image: "" },
          { name: "Adedamola Adeyemi, PMP", role: "Head, Projects & Operations – Nigson Properties", bio: "Leads project delivery and operations at Nigson Properties, overseeing real estate projects, process optimization, quality, and client satisfaction.", image: "" },
          { name: "Ladeinde Olubukola", role: "Head of Sales & Marketing", bio: "Leads sales, marketing, and business development across Nigson Group, driving revenue growth, brand positioning, partnerships, and market expansion.", image: "" },
        ],
      },
      {
        id: "advisory",
        title: "Advisory Board",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: { eyebrow: "Advisory Board", heading: "Advisory Board.", body: "" },
        cardsLabel: "Members",
        cardFields: [
          { key: "name", label: "Name", type: "text" },
          { key: "role", label: "Position", type: "text" },
          { key: "bio", label: "Description", type: "textarea" },
          { key: "image", label: "Photo", type: "image" },
        ],
        defaultCards: [
          { name: "Chidi Okoro", role: "Board Adviser", bio: "Provides strategic counsel on business growth, operational excellence, and corporate governance, drawing on over 30 years of executive leadership experience.", image: "" },
          { name: "Professor Nkemdilim Iheanachor", role: "Board Adviser", bio: "Provides strategic guidance on business growth, innovation, digital transformation, and long-term value creation, with expertise in strategy and international business.", image: "" },
        ],
      },
      {
        id: "careersCta",
        title: "Join our Team CTA",
        fields: [F.eyebrow, F.heading, F.body, F.btnLabel, F.btnLink],
        defaults: {
          eyebrow: "Careers",
          heading: "Join our Team.",
          body: "Build a career at one of Nigeria's most trusted diversified enterprises. Explore open roles across imports, distribution, properties and corporate functions.",
          btnLabel: "View open positions",
          btnLink: "/careers",
        },
        cardsLabel: "Highlights",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Full-time roles", body: "Grow across a diversified group" },
          { title: "Internships", body: "Learn from experienced leaders" },
          { title: "Creators", body: "Collaborate on campaigns" },
          { title: "Affiliates", body: "Earn with every referral" },
        ],
      },
    ],
  },

  {
    id: "insights",
    name: "Insights",
    path: "/insights",
    sections: [
      {
        id: "hero",
        title: "Hero",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Insights",
          heading: "Latest from Nigson.",
          body: "Product updates, industry trends and business news.",
        },
      },
      {
        id: "articles",
        title: "Insights Articles & Content",
        note: "Edit and manage the Insight articles, section headings, and bullet points displayed on this page.",
        fields: [
          { key: "intro", label: "Section intro", type: "textarea" },
          { key: "readLabel", label: "Read link label", type: "text" },
          { key: "emptyText", label: "Empty articles message", type: "text" },
        ],
        defaults: { intro: "", readLabel: "Read article", emptyText: "No insights articles are published yet." },
      },
      {
        id: "articleLayout",
        title: "Article page labels and actions",
        fields: [
          { key: "backLabel", label: "Back link label", type: "text" },
          { key: "authorPrefix", label: "Author prefix", type: "text" },
          { key: "readTimeSuffix", label: "Reading time suffix", type: "text" },
          { key: "questionText", label: "Question prompt", type: "text" },
          { key: "contactHeading", label: "Contact heading", type: "text" },
          { key: "whatsappLabel", label: "WhatsApp button label", type: "text" },
          { key: "whatsappLink", label: "WhatsApp button link", type: "link" },
          { key: "moreHeading", label: "Related articles heading", type: "text" },
          { key: "readLabel", label: "Read article link label", type: "text" },
          { key: "notFoundHeading", label: "Not found heading", type: "text" },
          { key: "notFoundBackLabel", label: "Not found back link label", type: "text" },
        ],
        defaults: {
          backLabel: "Back to Insights",
          authorPrefix: "By",
          readTimeSuffix: "min read",
          questionText: "Have questions about this article?",
          contactHeading: "Talk to our team.",
          whatsappLabel: "WhatsApp Sales",
          whatsappLink: "https://wa.me/2348073467809",
          moreHeading: "More from Nigson",
          readLabel: "Read article",
          notFoundHeading: "Article not found",
          notFoundBackLabel: "Back to Insights",
        },
      },
      {
        id: "cta",
        title: "CTA",
        fields: [F.heading, F.body, F.btnLabel, F.btnLink],
        defaults: {
          heading: "Want wholesale pricing on what you just read about?",
          body: "Our sales desk responds to every quote request within 24 hours.",
          btnLabel: "Request a quote",
          btnLink: "/quote",
        },
      },
    ],
  },

  {
    id: "shipping",
    name: "Shipping Information",
    path: "/support/shipping",
    sections: [
      {
        id: "hero",
        title: "Page heading",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Support",
          heading: "Shipping Information",
          body: "Fast, reliable delivery of Nigson products across Nigeria.",
        },
      },
      {
        id: "information",
        title: "Shipping information",
        fields: [],
        defaults: {},
        cardsLabel: "Shipping details",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Nationwide delivery", body: "We dispatch orders from our Lagos fulfilment hub to all 36 states. Orders confirmed before 12 noon are processed the same business day; orders placed later ship the next business day." },
          { title: "Delivery timelines", body: "Lagos: 1–2 business days. South-West: 2–3 business days. Other states: 3–5 business days. Remote locations may take up to 7 business days." },
          { title: "Order tracking", body: "Every confirmed order includes live tracking from your account. Open My Orders and select an order to see its current status, timeline and delivery updates." },
          { title: "Wholesale & bulk shipments", body: "Distributor and bulk orders ship via dedicated logistics partners with palletised packaging and insurance. Delivery schedules are confirmed on your quote approval." },
        ],
      },
      {
        id: "actions",
        title: "Page actions",
        fields: [
          { key: "contactLabel", label: "Contact button label", type: "text" },
          { key: "contactLink", label: "Contact button link", type: "link" },
          { key: "browseLabel", label: "Browse button label", type: "text" },
          { key: "browseLink", label: "Browse button link", type: "link" },
        ],
        defaults: { contactLabel: "Contact us", contactLink: "/contact", browseLabel: "Browse products", browseLink: "/products" },
      },
    ],
  },
  {
    id: "returns",
    name: "Returns & Exchanges",
    path: "/support/returns",
    sections: [
      {
        id: "hero",
        title: "Page heading",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Support",
          heading: "Returns & Exchanges",
          body: "Simple, transparent returns when a product isn't right.",
        },
      },
      {
        id: "information",
        title: "Returns information",
        fields: [],
        defaults: {},
        cardsLabel: "Returns details",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Return window", body: "You may return an unused product in its original packaging within 7 days of delivery. Products with physical damage not caused by Nigson are not eligible." },
          { title: "How to start a return", body: "Sign in, open My Orders, select the order and choose the items you want to return. Our support team will confirm pickup or drop-off within one business day." },
          { title: "Refunds", body: "Once the returned item passes inspection, refunds are issued to your original payment method within 3–7 business days. Cancelled orders follow the same refund process." },
          { title: "Warranty", body: "All Nigson electronics carry a 6–12 month warranty against manufacturing defects. Present your order number to claim warranty support." },
        ],
      },
      {
        id: "actions",
        title: "Page actions",
        fields: [
          { key: "contactLabel", label: "Contact button label", type: "text" },
          { key: "contactLink", label: "Contact button link", type: "link" },
          { key: "browseLabel", label: "Browse button label", type: "text" },
          { key: "browseLink", label: "Browse button link", type: "link" },
        ],
        defaults: { contactLabel: "Contact us", contactLink: "/contact", browseLabel: "Browse products", browseLink: "/products" },
      },
    ],
  },
  {
    id: "quote",
    name: "Request a Quote",
    path: "/quote",
    sections: [
      {
        id: "hero",
        title: "Page heading",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Get pricing",
          heading: "Request a quote.",
          body: "Choose a catalogue product and quantity. Our team will follow up with wholesale pricing.",
        },
      },
      {
        id: "requestForm",
        title: "Quote request form copy",
        fields: [
          { key: "successHeading", label: "Success heading", type: "text" },
          { key: "successBody", label: "Success message", type: "text" },
          { key: "loadingText", label: "Loading products message", type: "text" },
          { key: "productLabel", label: "Product label", type: "text" },
          { key: "productPlaceholder", label: "Product placeholder", type: "text" },
          { key: "variantLabel", label: "Variant label", type: "text" },
          { key: "noVariantsText", label: "Unavailable variants message", type: "text" },
          { key: "nameLabel", label: "Name label", type: "text" },
          { key: "namePlaceholder", label: "Name placeholder", type: "text" },
          { key: "phoneLabel", label: "Phone label", type: "text" },
          { key: "phonePlaceholder", label: "Phone placeholder", type: "text" },
          { key: "emailLabel", label: "Email label", type: "text" },
          { key: "emailPlaceholder", label: "Email placeholder", type: "text" },
          { key: "quantityLabel", label: "Quantity label", type: "text" },
          { key: "quantityPlaceholder", label: "Quantity placeholder", type: "text" },
          { key: "messageLabel", label: "Message label", type: "text" },
          { key: "messagePlaceholder", label: "Message placeholder", type: "text" },
          { key: "submittingLabel", label: "Submitting button label", type: "text" },
          { key: "submitLabel", label: "Submit button label", type: "text" },
          { key: "subjectPrefix", label: "Quote subject prefix", type: "text" },
          { key: "noMarketError", label: "No active market message", type: "text" },
          { key: "noProductsError", label: "No products message", type: "text" },
          { key: "loadProductsError", label: "Product loading error", type: "text" },
          { key: "loadVariantsError", label: "Variant loading error", type: "text" },
          { key: "invalidSelectionError", label: "Invalid selection error", type: "text" },
          { key: "signInMessage", label: "Sign-in required message", type: "text" },
          { key: "submitError", label: "Submission error message", type: "text" },
        ],
        defaults: {
          successHeading: "Quote request sent",
          successBody: "Redirecting you to your quote requests...",
          loadingText: "Loading available products...",
          productLabel: "Product",
          productPlaceholder: "Select a catalogue product",
          variantLabel: "Variant",
          noVariantsText: "This product has no currently available quoteable variants. Select another product.",
          nameLabel: "Name",
          namePlaceholder: "Your full name",
          phoneLabel: "Phone",
          phonePlaceholder: "+234 800 000 0000",
          emailLabel: "Email",
          emailPlaceholder: "you@company.com",
          quantityLabel: "Quantity",
          quantityPlaceholder: "1",
          messageLabel: "Specifications or message",
          messagePlaceholder: "Share specifications, delivery location, or timeline...",
          submittingLabel: "Submitting request...",
          submitLabel: "Send quote request",
          subjectPrefix: "Quote request",
          noMarketError: "No active NG market is available for quote requests.",
          noProductsError: "No catalogue products are currently available for quotes.",
          loadProductsError: "Unable to load quote products. Please refresh and try again.",
          loadVariantsError: "Unable to load variants for this product. Please choose another product.",
          invalidSelectionError: "Select an available product variant and enter a valid quantity.",
          signInMessage: "Sign in to submit a quote and track its status.",
          submitError: "Failed to submit quote request. Please check your details and try again.",
        },
      },
    ],
  },
  {
    id: "faqs",
    name: "FAQs",
    path: "/support/faqs",
    sections: [
      {
        id: "hero",
        title: "Page heading",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Support",
          heading: "Frequently Asked Questions",
          body: "Answers to the questions we hear most often.",
        },
      },
      {
        id: "questions",
        title: "Questions and answers",
        fields: [],
        defaults: {},
        cardsLabel: "FAQs",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Are Nigson products genuine?", body: "Yes. Every product is sourced through authorised channels, batch-verified and backed by a warranty against counterfeits." },
          { title: "Do you sell to individuals and businesses?", body: "Both. Shop any product in the catalogue, or register as a distributor for wholesale pricing, bulk discounts and dedicated account support." },
          { title: "How do I track my order?", body: "Sign in and open My Orders — each order shows live status from confirmation through delivery." },
          { title: "What payment methods do you accept?", body: "Credit card, debit card and net banking at checkout. Distributor orders can be settled by bank transfer against an approved quote." },
          { title: "Can I cancel an order?", body: "Confirmed orders can be cancelled before they ship from My Orders → Order Details. Paid orders receive a refund within 3–7 business days." },
        ],
      },
      {
        id: "cta",
        title: "Page actions",
        fields: [
          { key: "contactLabel", label: "Contact button label", type: "text" },
          { key: "contactLink", label: "Contact button link", type: "link" },
          { key: "browseLabel", label: "Browse button label", type: "text" },
          { key: "browseLink", label: "Browse button link", type: "link" },
        ],
        defaults: {
          contactLabel: "Contact us",
          contactLink: "/contact",
          browseLabel: "Browse products",
          browseLink: "/products",
        },
      },
    ],
  },

  {
    id: "help",
    name: "Help Center",
    path: "/support/help",
    sections: [
      {
        id: "hero",
        title: "Page heading",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Support",
          heading: "Help Center",
          body: "We're here to help — reach us through any channel.",
        },
      },
      {
        id: "channels",
        title: "Help channels",
        fields: [],
        defaults: {},
        cardsLabel: "Help topics",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Chat with us", body: "Use the chat assistant in the corner of any page for instant answers about products, pricing, orders and delivery." },
          { title: "WhatsApp support", body: "Message us on WhatsApp for quick order help, stock questions and product advice. Response time is typically under 15 minutes during business hours." },
          { title: "Contact our team", body: "For detailed enquiries, quotes or partnership discussions, use the Contact page and a Nigson specialist will reply within one business day." },
          { title: "Business hours", body: "Monday to Saturday, 8:00am – 6:00pm WAT. Online orders and chat are available around the clock." },
        ],
      },
      {
        id: "cta",
        title: "Page actions",
        fields: [
          { key: "contactLabel", label: "Contact button label", type: "text" },
          { key: "contactLink", label: "Contact button link", type: "link" },
          { key: "browseLabel", label: "Browse button label", type: "text" },
          { key: "browseLink", label: "Browse button link", type: "link" },
        ],
        defaults: {
          contactLabel: "Contact us",
          contactLink: "/contact",
          browseLabel: "Browse products",
          browseLink: "/products",
        },
      },
    ],
  },
  {
    id: "contact",
    name: "Contact",
    path: "/contact",
    sections: [
      {
        id: "hero",
        title: "Hero",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Get in touch",
          heading: "Talk to Nigson.",
          body: "Sales, partnerships, or a dedicated complaints channel — we're here.",
        },
      },
      {
        id: "info",
        title: "Contact information",
        fields: [
          { key: "officeTitle", label: "Office title", type: "text" },
          { key: "address", label: "Address", type: "textarea" },
          { key: "phoneTitle", label: "Phone title", type: "text" },
          { key: "phone", label: "Phone number", type: "text" },
          { key: "emailTitle", label: "Email title", type: "text" },
          { key: "email", label: "Email address", type: "text" },
          { key: "whatsappTitle", label: "WhatsApp title", type: "text" },
          { key: "whatsappBody", label: "WhatsApp text", type: "text" },
          { key: "whatsappLink", label: "WhatsApp link", type: "link" },
        ],
        defaults: {
          officeTitle: "Corporate office",
          address: "Plot 30B, Oladimeji Alo Street,\nOff Freedom Way, Ikate, Lekki, Lagos.",
          phoneTitle: "Phone",
          phone: "+234 807 346 7809",
          emailTitle: "Email",
          email: "info@nigson.com",
          whatsappTitle: "Chat on WhatsApp",
          whatsappBody: "Fastest way to reach sales.",
          whatsappLink: "https://wa.me/2348073467809",
        },
      },
      {
        id: "map",
        title: "Map",
        fields: [
          { key: "title", label: "Map title", type: "text" },
          { key: "embedUrl", label: "Google Maps embed URL", type: "link" },
        ],
        defaults: {
          title: "Nigson HQ",
          embedUrl: "https://www.google.com/maps?q=Ikate+Lekki+Lagos&output=embed",
        },
      },
      {
        id: "form",
        title: "Contact form",
        fields: [
          { key: "heading", label: "Form heading", type: "text" },
          { key: "successHeading", label: "Success heading", type: "text" },
          { key: "nameLabel", label: "Name label", type: "text" },
          { key: "namePlaceholder", label: "Name placeholder", type: "text" },
          { key: "emailLabel", label: "Email label", type: "text" },
          { key: "emailPlaceholder", label: "Email placeholder", type: "text" },
          { key: "subjectLabel", label: "Subject label", type: "text" },
          { key: "subjectPlaceholder", label: "Subject placeholder", type: "text" },
          { key: "typeLabel", label: "Enquiry type label", type: "text" },
          { key: "typeOptions", label: "Enquiry type options (one per line)", type: "textarea" },
          { key: "messageLabel", label: "Message label", type: "text" },
          { key: "messagePlaceholder", label: "Message placeholder", type: "text" },
          { key: "btnLabel", label: "Submit button", type: "text" },
          { key: "successText", label: "Success message", type: "text" },
          { key: "submitErrorText", label: "Submission error message", type: "text" },
          { key: "unexpectedErrorText", label: "Unexpected error message", type: "text" },
        ],
        defaults: {
          heading: "Send us a message",
          successHeading: "Message sent",
          nameLabel: "Full name",
          namePlaceholder: "Your full name",
          emailLabel: "Email",
          emailPlaceholder: "you@company.com",
          subjectLabel: "Subject",
          subjectPlaceholder: "How can we help?",
          typeLabel: "Type",
          typeOptions: "General inquiry\nSales / Wholesale\nComplaint\nPartnership",
          messageLabel: "Message",
          messagePlaceholder: "Tell us how we can help...",
          btnLabel: "Send message",
          successText: "Thank you — we'll be in touch within 24 hours.",
          submitErrorText: "Failed to send enquiry. Please check your information and try again.",
          unexpectedErrorText: "An unexpected error occurred. Please try again.",
        },
      },
    ],
  },

  {
    id: "distributor",
    name: "Become a Partner",
    path: "/distributor",
    sections: [
      {
        id: "hero",
        title: "Hero",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Partner with Nigson",
          heading: "Become a Nigson distributor.",
          body: "Join Nigeria's most reliable distribution network for phone accessories, power solutions and FMCG.",
        },
      },
      {
        id: "benefits",
        title: "Benefits",
        fields: [{ key: "heading", label: "Heading", type: "text" }],
        defaults: { heading: "What you get" },
        cardsLabel: "Benefits",
        cardFields: [{ key: "title", label: "Benefit", type: "text" }],
        defaultCards: [
          { title: "Exclusive wholesale pricing" },
          { title: "Priority access to new SKUs & launches" },
          { title: "Reliable, consistent supply" },
          { title: "Marketing and merchandising support" },
          { title: "Dedicated sales rep" },
        ],
      },
      {
        id: "tabs",
        title: "Partnership tabs",
        fields: [
          { key: "wholesaler", label: "Wholesaler tab", type: "text" },
          { key: "distributor", label: "Distributor tab", type: "text" },
          { key: "affiliate", label: "Affiliate tab", type: "text" },
        ],
        defaults: { wholesaler: "Wholesaler", distributor: "Distributor", affiliate: "Affiliate Marketer" },
      },
      {
        id: "wholesalerBenefits",
        title: "Wholesaler benefits",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Trade & Bulk Sourcing",
          heading: "Wholesale Benefits",
          body: "Direct tier-1 factory pricing and rapid dispatch for bulk stockists and retailers.",
        },
        cardsLabel: "Benefits",
        cardFields: [
          { key: "title", label: "Benefit title", type: "text" },
          { key: "body", label: "Benefit description", type: "textarea" },
        ],
        defaultCards: [
          { title: "Tiered Wholesale Margins", body: "Up to 35-40% profit on carton and pallet trade orders." },
          { title: "Lagos Central Hub Dispatch", body: "24-48 hr delivery nationwide across Alaba, Computer Village, Kano & Onitsha." },
          { title: "Official 12-Month Warranty", body: "Direct RMA replacement guarantee for your retail customers." },
          { title: "Trade Settlement Options", body: "Cash on delivery at Lagos hub or 14-day revolving trade terms." },
        ],
      },
      {
        id: "distributorBenefits",
        title: "Distributor benefits",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Regional Enterprise Network",
          heading: "Distributor Privileges",
          body: "Accredited corporate distribution rights with price book exclusivity and contract backing.",
        },
        cardsLabel: "Benefits",
        cardFields: [
          { key: "title", label: "Benefit title", type: "text" },
          { key: "body", label: "Benefit description", type: "textarea" },
        ],
        defaultCards: [
          { title: "Exclusive State / Regional Territory", body: "Protected distribution channel in your designated Nigerian market." },
          { title: "Enterprise Price Book", body: "Direct manufacturer price book entitlement with volume rebate structures." },
          { title: "Marketing Co-Op Funds", body: "Branded point-of-sale displays, roadside branding, and digital lead routing." },
          { title: "Corporate Credit Line", body: "Up to ₦50M revolving commercial facility for vetted incorporated businesses." },
        ],
      },
      {
        id: "affiliateBenefits",
        title: "Affiliate benefits",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Creators & Promoters",
          heading: "Affiliate Benefits",
          body: "Monetize your audience with high-converting electronics and weekly Nigerian bank payouts.",
        },
        cardsLabel: "Benefits",
        cardFields: [
          { key: "title", label: "Benefit title", type: "text" },
          { key: "body", label: "Benefit description", type: "textarea" },
        ],
        defaultCards: [
          { title: "Up to 15% Commission", body: "High payout on every confirmed order made through your referral link." },
          { title: "30-Day Cookie Window", body: "Receive commission even if your followers complete checkout days later." },
          { title: "Weekly NUBAN Bank Payouts", body: "Direct bank transfer disbursement every Monday to any Nigerian bank." },
          { title: "Review Units & Unboxing Kits", body: "Top promoters receive free samples of upcoming chargers and earbuds." },
        ],
      },
      {
        id: "reviewNote",
        title: "Commercial review note",
        fields: [
          { key: "heading", label: "Heading", type: "text" },
          { key: "body", label: "Description", type: "textarea" },
        ],
        defaults: {
          heading: "Direct Commercial Review",
          body: "Applications are reviewed directly by our commercial operations desk with 24-hour response SLA across Nigerian trade zones.",
        },
      },
      {
        id: "formMessages",
        title: "Application guidance and messages",
        fields: [
          { key: "submissionNoticeHeading", label: "Submission notice heading", type: "text" },
          { key: "applicationRequirementsText", label: "Application requirements guidance", type: "textarea" },
          { key: "signInHeading", label: "Sign-in prompt heading", type: "text" },
          { key: "signInBody", label: "Sign-in prompt text", type: "textarea" },
          { key: "signInButtonLabel", label: "Sign-in button label", type: "text" },
          { key: "documentPendingText", label: "Document scan pending message", type: "text" },
          { key: "documentApprovedText", label: "Document scan approved message", type: "text" },
          { key: "checkDocumentLabel", label: "Check scan button label", type: "text" },
          { key: "checkingDocumentLabel", label: "Checking scan button label", type: "text" },
          { key: "downloadDocumentLabel", label: "Download document link label", type: "text" },
          { key: "applicationsHeading", label: "Submitted applications heading", type: "text" },
          { key: "refreshApplicationsLabel", label: "Refresh status label", type: "text" },
          { key: "loadingApplicationsText", label: "Applications loading message", type: "text" },
          { key: "emptyApplicationsText", label: "No applications message", type: "text" },
          { key: "applicationIdPrefix", label: "Application identifier prefix", type: "text" },
          { key: "submittedDatePrefix", label: "Submitted date prefix", type: "text" },
          { key: "requiredSuffix", label: "Required field message suffix", type: "text" },
          { key: "shortNameText", label: "Short name validation message", type: "text" },
          { key: "invalidEmailText", label: "Invalid email validation message", type: "text" },
          { key: "invalidPhoneText", label: "Invalid phone validation message", type: "text" },
          { key: "invalidAccountNumberText", label: "Invalid account number message", type: "text" },
          { key: "requiredFieldsText", label: "Required fields submission message", type: "text" },
          { key: "documentScanRequiredText", label: "Document scan requirement message", type: "text" },
          { key: "documentUploadRequiredText", label: "Document upload requirement message", type: "text" },
          { key: "verifiedDocumentRequiredText", label: "Verified document required message", type: "text" },
          { key: "genericSubmitErrorText", label: "Generic submission error message", type: "text" },
          { key: "invalidUploadText", label: "Invalid document upload message", type: "text" },
          { key: "uploadFailureText", label: "Document upload failure message", type: "text" },
          { key: "documentUnavailableText", label: "Document unavailable message", type: "textarea" },
          { key: "checkStatusFailureText", label: "Document status check failure message", type: "text" },
        ],
        defaults: {
          submissionNoticeHeading: "Submission Notice",
          applicationRequirementsText: "Authenticated applicants must upload genuine business-registration proof and wait for its security scan. Unauthenticated submissions are recorded as enquiries only.",
          signInHeading: "Account Sign-In Required for Distributor Application",
          signInBody: "Sign in with your Nigson customer account to upload your CAC registration certificate and track your distributor application status.",
          signInButtonLabel: "Sign In to Apply",
          documentPendingText: "Upload complete. The document is awaiting security-scan approval.",
          documentApprovedText: "The document passed the security scan and is ready to submit.",
          checkDocumentLabel: "Check scan status",
          checkingDocumentLabel: "Checking scan status...",
          downloadDocumentLabel: "Download uploaded document",
          applicationsHeading: "Your Submitted Distributor Applications",
          refreshApplicationsLabel: "Refresh Status",
          loadingApplicationsText: "Loading your applications from database...",
          emptyApplicationsText: "No distributor applications found for your account yet.",
          applicationIdPrefix: "Application APP-D",
          submittedDatePrefix: "Submitted",
          requiredSuffix: " is required",
          shortNameText: "Name must be at least 2 characters",
          invalidEmailText: "Please enter a valid email address",
          invalidPhoneText: "Please enter a valid phone number (digits only, 7-15 digits)",
          invalidAccountNumberText: "Account number must be exactly 10 digits (NUBAN)",
          requiredFieldsText: "Please fill out all required fields correctly before submitting.",
          documentScanRequiredText: "The business-registration document must pass the security scan before you can submit the application.",
          documentUploadRequiredText: "Upload a business-registration document and wait for its security scan before submitting the application.",
          verifiedDocumentRequiredText: "Your enquiry was received, but a verified registration document is required to create the distributor application.",
          genericSubmitErrorText: "Could not submit your application. Please check your connection and try again.",
          invalidUploadText: "Choose a PDF, JPEG, or PNG file no larger than 10 MB with a valid filename.",
          uploadFailureText: "The document upload could not be completed.",
          documentUnavailableText: "The document is not available for download yet. It may still be scanning or may have been rejected; try again later or upload a different file.",
          checkStatusFailureText: "Could not check the document scan status.",
        },
      },
      {
        id: "wholesalerForm",
        title: "Wholesaler application intro",
        fields: [
          F.eyebrow, F.heading, F.body, F.btnLabel,
          { key: "submittingLabel", label: "Submitting button label", type: "text" },
          { key: "successHeading", label: "Success heading", type: "text" },
          { key: "successGreeting", label: "Success greeting", type: "text" },
          { key: "successMiddle", label: "Success message before business name", type: "text" },
          { key: "successEnding", label: "Success message after business name", type: "text" },
          { key: "resetLabel", label: "Submit another button", type: "text" },
          { key: "companyLabel", label: "Business name label", type: "text" },
          { key: "companyPlaceholder", label: "Business name placeholder", type: "text" },
          { key: "contactLabel", label: "Contact name label", type: "text" },
          { key: "contactPlaceholder", label: "Contact name placeholder", type: "text" },
          { key: "emailLabel", label: "Email label", type: "text" },
          { key: "emailPlaceholder", label: "Email placeholder", type: "text" },
          { key: "phoneLabel", label: "Phone label", type: "text" },
          { key: "phonePlaceholder", label: "Phone placeholder", type: "text" },
          { key: "territoryLabel", label: "Territory label", type: "text" },
          { key: "territoryPlaceholder", label: "Territory placeholder", type: "text" },
          { key: "yearsLabel", label: "Years of operation label", type: "text" },
          { key: "yearsPlaceholder", label: "Years of operation placeholder", type: "text" },
          { key: "addressLabel", label: "Delivery address label", type: "text" },
          { key: "addressPlaceholder", label: "Delivery address placeholder", type: "text" },
          { key: "productInterestLabel", label: "Product interest label", type: "text" },
          { key: "productOptions", label: "Product interest options (one per line)", type: "textarea" },
          { key: "volumeLabel", label: "Order volume label", type: "text" },
          { key: "volumeOptions", label: "Order volume options (one per line)", type: "textarea" },
          { key: "paymentTermsLabel", label: "Settlement terms label", type: "text" },
          { key: "paymentTermsOptions", label: "Settlement terms options (one per line)", type: "textarea" },
        ],
        defaults: {
          eyebrow: "Bulk Trade Merchants",
          heading: "Wholesaler Application",
          body: "Register your shop, electronics retail outlet, or market distribution stall.",
          btnLabel: "Submit Wholesaler Application",
          submittingLabel: "Submitting to Backend...",
          successHeading: "Wholesale Application Received",
          successGreeting: "Thank you,",
          successMiddle: "Your application for",
          successEnding: "has been recorded in the database. Our wholesale desk will contact you via WhatsApp / email within 24 hours.",
          resetLabel: "Submit another wholesale enquiry",
          companyLabel: "Business / Store Name",
          companyPlaceholder: "e.g. Alaba Electronics Mart",
          contactLabel: "Contact Person Name",
          contactPlaceholder: "Full name",
          emailLabel: "Email Address",
          emailPlaceholder: "name@company.com",
          phoneLabel: "Phone / WhatsApp (Numbers Only)",
          phonePlaceholder: "+234 800 000 0000",
          territoryLabel: "Trading Territory / State",
          territoryPlaceholder: "e.g. Lagos (Alaba), Kano, Onitsha",
          yearsLabel: "Years of Operation",
          yearsPlaceholder: "e.g. 3",
          addressLabel: "Store / Warehouse Delivery Address",
          addressPlaceholder: "Physical shop or warehouse location for shipments",
          productInterestLabel: "Primary Product Interest",
          productOptions: "Phone accessories (Chargers, Cables, Earbuds)\nPower solutions (Power banks, Extension boxes)\nMotion lights & smart home devices\nFull Nigson product catalogue",
          volumeLabel: "Estimated Monthly Order Volume",
          volumeOptions: "₦1,000,000 - ₦3,000,000 / month\n₦3,000,000 - ₦10,000,000 / month\n₦10,000,000 - ₦25,000,000 / month\n₦25,000,000+ / month (Pallet volumes)",
          paymentTermsLabel: "Preferred Settlement Terms",
          paymentTermsOptions: "Cash / POS on delivery at Lagos hub\nBank wire transfer pre-payment\n14-Day trade credit terms (Subject to vetting)",
        },
      },
      {
        id: "affiliateForm",
        title: "Affiliate application intro",
        fields: [
          F.eyebrow, F.heading, F.body, F.btnLabel,
          { key: "submittingLabel", label: "Submitting button label", type: "text" },
          { key: "successHeading", label: "Success heading", type: "text" },
          { key: "successGreeting", label: "Success message before applicant name", type: "text" },
          { key: "successEnding", label: "Success message after applicant name", type: "text" },
          { key: "resetLabel", label: "Submit another button", type: "text" },
          { key: "nameLabel", label: "Name label", type: "text" },
          { key: "namePlaceholder", label: "Name placeholder", type: "text" },
          { key: "emailLabel", label: "Email label", type: "text" },
          { key: "emailPlaceholder", label: "Email placeholder", type: "text" },
          { key: "phoneLabel", label: "WhatsApp label", type: "text" },
          { key: "phonePlaceholder", label: "WhatsApp placeholder", type: "text" },
          { key: "locationLabel", label: "Location label", type: "text" },
          { key: "locationPlaceholder", label: "Location placeholder", type: "text" },
          { key: "channelsLabel", label: "Social channels label", type: "text" },
          { key: "channelsPlaceholder", label: "Social channels placeholder", type: "text" },
          { key: "audienceLabel", label: "Audience reach label", type: "text" },
          { key: "audienceOptions", label: "Audience options (one per line)", type: "textarea" },
          { key: "nicheLabel", label: "Content focus label", type: "text" },
          { key: "nicheOptions", label: "Content focus options (one per line)", type: "textarea" },
          { key: "bankDetailsHeading", label: "Bank details heading", type: "text" },
          { key: "bankNameLabel", label: "Bank name label", type: "text" },
          { key: "bankNamePlaceholder", label: "Bank name placeholder", type: "text" },
          { key: "accountNumberLabel", label: "Account number label", type: "text" },
          { key: "accountNumberPlaceholder", label: "Account number placeholder", type: "text" },
          { key: "accountNameLabel", label: "Account holder label", type: "text" },
          { key: "accountNamePlaceholder", label: "Account holder placeholder", type: "text" },
          { key: "strategyLabel", label: "Promotion strategy label", type: "text" },
          { key: "strategyPlaceholder", label: "Promotion strategy placeholder", type: "text" },
        ],
        defaults: {
          eyebrow: "Digital Creators & Affiliates",
          heading: "Affiliate Marketer / Creator Application",
          body: "Monetize your followers, tech blogs, social media pages, and WhatsApp retail groups.",
          btnLabel: "Submit Affiliate Application",
          submittingLabel: "Submitting to Backend...",
          successHeading: "Affiliate Application Received!",
          successGreeting: "Welcome to the Nigson Creator Network,",
          successEnding: "Your application has been logged into the partner database. Our affiliate manager will send your onboarding guide and custom referral link within 24 hours.",
          resetLabel: "Submit another affiliate application",
          nameLabel: "Full Legal Name",
          namePlaceholder: "First & Last Name",
          emailLabel: "Primary Email",
          emailPlaceholder: "you@domain.com",
          phoneLabel: "WhatsApp Number (Numbers Only)",
          phonePlaceholder: "+234 800 000 0000",
          locationLabel: "State / City of Operation",
          locationPlaceholder: "e.g. Lagos, Abuja, Port Harcourt",
          channelsLabel: "Primary Social Channel Links / Handles",
          channelsPlaceholder: "e.g. @tech_reviewer (TikTok), youtube.com/c/gadgetreviews, blog.com",
          audienceLabel: "Audience Reach / Followers",
          audienceOptions: "Under 5,000 followers\n5,000 - 25,000 followers\n25,000 - 100,000 followers\n100,000 - 500,000 followers\n500,000+ followers (Top Tier Creator)",
          nicheLabel: "Content Focus / Niche",
          nicheOptions: "Mobile phones & charging gear\nGaming & PC hardware\nStudent lifestyle & tech campus deals\nGeneral gadgets & smart home",
          bankDetailsHeading: "Nigerian Bank Commission Settlement Details",
          bankNameLabel: "Bank Name",
          bankNamePlaceholder: "e.g. GTBank / Access",
          accountNumberLabel: "NUBAN Account (10 Numbers Only)",
          accountNumberPlaceholder: "0123456789",
          accountNameLabel: "Account Holder Name",
          accountNamePlaceholder: "Full account name",
          strategyLabel: "Promotion Strategy",
          strategyPlaceholder: "Describe how you plan to showcase Nigson products to your audience...",
        },
      },
      {
        id: "form",
        title: "Corporate distributor application form",
        fields: [
          { key: "eyebrow", label: "Eyebrow", type: "text" },
          { key: "heading", label: "Form heading", type: "text" },
          { key: "body", label: "Form intro", type: "textarea" },
          { key: "btnLabel", label: "Submit button", type: "text" },
          { key: "successText", label: "Success message", type: "text" },
          { key: "submittingLabel", label: "Submitting button label", type: "text" },
          { key: "applicationSuccessHeading", label: "Application success heading", type: "text" },
          { key: "enquirySuccessHeading", label: "Enquiry success heading", type: "text" },
          { key: "enquiryTextBefore", label: "Enquiry success text before company", type: "text" },
          { key: "enquiryTextAfter", label: "Enquiry success text after company", type: "text" },
          { key: "resetLabel", label: "Submit another button", type: "text" },
          { key: "entityLabel", label: "Legal entity label", type: "text" },
          { key: "entityPlaceholder", label: "Legal entity placeholder", type: "text" },
          { key: "registrationLabel", label: "Business registration label", type: "text" },
          { key: "registrationPlaceholder", label: "Business registration placeholder", type: "text" },
          { key: "territoryLabel", label: "Territory label", type: "text" },
          { key: "territoryPlaceholder", label: "Territory placeholder", type: "text" },
          { key: "directorLabel", label: "Director name label", type: "text" },
          { key: "directorPlaceholder", label: "Director name placeholder", type: "text" },
          { key: "emailLabel", label: "Corporate email label", type: "text" },
          { key: "emailPlaceholder", label: "Corporate email placeholder", type: "text" },
          { key: "phoneLabel", label: "Phone label", type: "text" },
          { key: "phonePlaceholder", label: "Phone placeholder", type: "text" },
          { key: "addressLabel", label: "Office address label", type: "text" },
          { key: "addressPlaceholder", label: "Office address placeholder", type: "text" },
          { key: "turnoverLabel", label: "Annual turnover label", type: "text" },
          { key: "turnoverOptions", label: "Turnover options (one per line)", type: "textarea" },
          { key: "logisticsLabel", label: "Logistics capacity label", type: "text" },
          { key: "logisticsOptions", label: "Logistics options (one per line)", type: "textarea" },
          { key: "proofLabel", label: "Business proof label", type: "text" },
          { key: "proofHelp", label: "Business proof instructions", type: "textarea" },
        ],
        defaults: {
          eyebrow: "Exclusive Corporate Channel",
          heading: "Distributor application",
          body: "Tell us about your business and our team will review your application.",
          btnLabel: "Submit application",
          successText: "Application received — we'll review and get back to you.",
          submittingLabel: "Submitting to Backend...",
          applicationSuccessHeading: "Corporate Distributor Application Submitted",
          enquirySuccessHeading: "Distributor Enquiry Received",
          enquiryTextBefore: "Your enquiry for",
          enquiryTextAfter: "was sent to Nigson. This does not create a distributor application; a signed-in application with a verified registration document is required.",
          resetLabel: "Submit another distributor enquiry",
          entityLabel: "Registered Legal Entity Name",
          entityPlaceholder: "e.g. Nigson West Africa Distribution Ltd",
          registrationLabel: "CAC RC / Business Reg Number",
          registrationPlaceholder: "e.g. RC-1849204",
          territoryLabel: "Designated Exclusive Territory",
          territoryPlaceholder: "e.g. South-West Zone (Oyo, Ogun, Osun)",
          directorLabel: "Managing Director / Commercial Lead",
          directorPlaceholder: "Full legal name",
          emailLabel: "Official Corporate Email",
          emailPlaceholder: "corporate@company.com",
          phoneLabel: "Executive Direct Phone (Numbers Only)",
          phonePlaceholder: "+234 800 000 0000",
          addressLabel: "Registered Corporate Office Address",
          addressPlaceholder: "Physical office & logistics depot address",
          turnoverLabel: "Annual Distribution Turnover",
          turnoverOptions: "₦50,000,000 - ₦200,000,000\n₦200,000,000 - ₦500,000,000\n₦50,000,000 - ₦1,500,000,000\n₦1,500,000,000+ (Tier-1 Regional Enterprise)",
          logisticsLabel: "Warehouse Logistics Capacity",
          logisticsOptions: "Dedicated warehouse (1,000 - 5,000 sq ft)\nCentral logistics hub (5,000 - 20,000 sq ft)\nFleet distribution vans & trucks (3 - 10 vehicles)\nNationwide multi-hub facilities (10+ vehicles)",
          proofLabel: "Business registration proof",
          proofHelp: "PDF, JPEG, or PNG; maximum 10 MB. The document must pass the server-side security scan before you can submit.",
        },
      },
    ],
  },

  {
    id: "careers",
    name: "Careers",
    path: "/careers",
    sections: [
      {
        id: "hero",
        title: "Hero",
        fields: [F.eyebrow, F.heading, F.body],
        defaults: {
          eyebrow: "Join our team",
          heading: "Build a career at Nigson.",
          body: "We're growing across imports, real estate and consumer brands — and we're looking for ambitious people to grow with us.",
        },
      },
      {
        id: "tracks",
        title: "Company introduction / tracks",
        fields: [],
        defaults: {},
        cardsLabel: "Tracks",
        cardFields: cardTitleBody,
        defaultCards: [
          { title: "Full-time roles", body: "Grow with a diversified enterprise across imports, distribution and properties." },
          { title: "Internships", body: "Learn from experienced leaders while building real business impact." },
          { title: "Creators & influencers", body: "Collaborate on product launches and campaigns across our channels." },
          { title: "Affiliate marketers", body: "Earn commission promoting Nigson's product range." },
        ],
      },
      {
        id: "openings",
        title: "Job listings",
        fields: [
          { key: "heading", label: "Heading", type: "text" },
          { key: "btnLabel", label: "Apply button label", type: "text" },
          { key: "applyEmail", label: "Apply email", type: "text" },
          { key: "emailIntro", label: "Apply email introduction", type: "text" },
        ],
        defaults: {
          heading: "Open positions",
          btnLabel: "Apply now",
          applyEmail: "careers@nigson.com",
          emailIntro: "Applications can also be sent to",
        },
        cardsLabel: "Openings",
        cardFields: [
          { key: "title", label: "Role", type: "text" },
          { key: "type", label: "Type", type: "text" },
          { key: "location", label: "Location", type: "text" },
        ],
        defaultCards: [
          { title: "Sales Executive — Phone Accessories", type: "Full-time", location: "Lagos" },
          { title: "Warehouse Operations Manager", type: "Full-time", location: "Lagos" },
          { title: "Digital Marketing Associate", type: "Full-time", location: "Lagos / Remote" },
          { title: "Business Development Intern", type: "Internship", location: "Lagos" },
        ],
      },
      {
        id: "applicationForm",
        title: "Application form copy",
        fields: [
          { key: "successText", label: "Success message", type: "text" },
          { key: "namePlaceholder", label: "Name placeholder", type: "text" },
          { key: "emailPlaceholder", label: "Email placeholder", type: "text" },
          { key: "phonePlaceholder", label: "Phone placeholder", type: "text" },
          { key: "cvPlaceholder", label: "CV placeholder", type: "text" },
          { key: "coverLetterPlaceholder", label: "Cover letter placeholder", type: "text" },
          { key: "submitLabel", label: "Submit button label", type: "text" },
          { key: "submittingLabel", label: "Submitting button label", type: "text" },
          { key: "cancelLabel", label: "Cancel button label", type: "text" },
        ],
        defaults: {
          successText: "Application submitted successfully. We will be in touch!",
          namePlaceholder: "Full Name",
          emailPlaceholder: "Email Address",
          phonePlaceholder: "Phone Number",
          cvPlaceholder: "Link to Resume/CV (URL)",
          coverLetterPlaceholder: "Cover Letter (Optional)",
          submitLabel: "Submit Application",
          submittingLabel: "Submitting...",
          cancelLabel: "Cancel",
        },
      },
    ],
  },
];

export const pageDef = (id: string) => PAGES.find((p) => p.id === id);
export const sectionDef = (pageId: string, sectionId: string) => pageDef(pageId)?.sections.find((s) => s.id === sectionId);

/* -------------------------------- defaults -------------------------------- */

const defaultPage = (def: PageDef): PageContent => ({
  id: def.id,
  status: "Draft",
  updatedAt: new Date(0).toISOString(),
  sections: def.sections.map((s) => ({
    id: s.id,
    visible: true,
    fields: { ...s.defaults },
    cards: (s.defaultCards ?? []).map((c, i) => ({ id: `${s.id}_c${i}`, fields: { ...c } })),
  })),
});

const defaultStore = (): Record<string, PageContent> =>
  Object.fromEntries(PAGES.map((p) => [p.id, defaultPage(p)]));

/* -------------------------------- service -------------------------------- */

const KEY = "nigson_cms_v4";

export type CmsState = { published: Record<string, PageContent>; drafts: Record<string, PageContent> };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

function mergeWithDefaults(saved: Partial<CmsState> | null): CmsState {
  const base: CmsState = { published: defaultStore(), drafts: defaultStore() };
  if (!saved) return base;
  for (const key of ["published", "drafts"] as const) {
    const bucket = saved[key];
    if (!bucket) continue;
    for (const def of PAGES) {
      const s = bucket[def.id];
      if (!s) continue;
      const fallback = base[key][def.id];
      base[key][def.id] = {
        id: def.id,
        status: s.status === "Draft" ? "Draft" : "Published",
        updatedAt: s.updatedAt ?? fallback.updatedAt,
        sections: def.sections.map((sd) => {
          const found = (s.sections ?? []).find((x) => x.id === sd.id);
          const fb = fallback.sections.find((x) => x.id === sd.id)!;
          if (!found) return fb;
          return {
            id: sd.id,
            visible: found.visible !== false,
            fields: { ...fb.fields, ...(found.fields ?? {}) },
            cards: Array.isArray(found.cards) ? found.cards : fb.cards,
          };
        }).sort((a, b) => {
          const order = (s.sections ?? []).map((x) => x.id);
          const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
          return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        }),
      };
    }
  }
  return base;
}

export type SectionApi = {
  id: string;
  visible: boolean;
  t: (key: string) => string;
  cards: <T>(mapper: (fields: Record<string, string>, index: number) => T) => T[];
};

@Injectable({providedIn:'root'})
export class CmsService {
  private http=inject(HttpClient);
  private session=inject(SessionService);
  readonly canPublish=computed(()=>this.session.isAdmin()||(this.session.hasRole('CONTENT_EDITOR')&&this.session.hasRole('CONTENT_PUBLISHER')));
  readonly isPublishing=signal(false);
  readonly error=signal('');
  readonly state=signal<CmsState>({published:defaultStore(),drafts:defaultStore()});
  readonly hydrated=signal(false);
  readonly drafts=computed(()=>this.state().drafts);
  readonly published=computed(()=>this.state().published);
  private records:any[]=[];
  constructor(){ this.syncFromDatabase(); }
  message(e:any){return e?.error?.detail || e?.message || 'Content request failed.';}
  private headers(version?:number){
    if(version!==undefined && !Number.isSafeInteger(version)) throw new Error('Reload the content before saving: current version is missing.');
    const csrf = this.session.csrfToken();
    return {
      'Idempotency-Key':crypto.randomUUID(),
      ...(csrf ? {'X-CSRF-TOKEN': csrf} : {}),
      ...(version===undefined?{}:{'If-Match':`"${version}"`})
    };
  }
  private list(path:string,page=0):Observable<any[]> {
    return this.http.get<any>(`${path}${path.includes('?')?'&':'?'}page=${page}&size=100`).pipe(switchMap(r=>{
      const rows=r.items??r.content;
      if(!Array.isArray(rows))throw new Error('Invalid content list response.');
      return page+1<r.totalPages?this.list(path,page+1).pipe(map(next=>[...rows,...next])):of(rows);
    }));
  }
  loadStaffContent():Observable<any[]> {return this.list('/api/v1/staff/content').pipe(tap(rows=>this.records=rows));}
  private type(id:string){return ({home:'HOME',about:'ABOUT',contact:'CONTACT',careers:'CAREERS',insights:'HOME',distributor:'DIVISION',faqs:'FAQ'} as Record<string,string>)[id] || 'DIVISION';}
  private decode(row:any):PageContent|null {
    try {
      const definition = pageDef(row.slug);
      if (!definition) return null;

      const sections = (row.body?.blocks || [])
        .filter((block:any) => block.type === 'TEXT')
        .map((block:any) => JSON.parse(block.text));
      if (!sections.length || !sections.every((section:any) => section.id && section.fields && Array.isArray(section.cards))) return null;

      if (row.slug === 'home') {
        const footer = sections.find((section:any) => section.id === 'footer');
        const footerDefinition = pageDef('home')?.sections.find((section) => section.id === 'footer');
        const copyright = footer?.fields?.['copyright'];
        if (typeof copyright === 'string' && copyright.trim() && !/^©\s*\d{4}\b/.test(copyright.trim())) {
          footer.fields['copyright'] = '© ' + new Date().getFullYear() + ' ' + copyright.trim();
        }
        if (footer && footer.fields?.['navigationVersion'] !== '1') {
          if (!Array.isArray(footer.cards) || footer.cards.length === 0) {
            footer.cards = (footerDefinition?.defaultCards ?? []).map((fields, index) => ({
              id: 'footer_c' + index,
              fields: { ...fields },
            }));
          }
          footer.fields ??= {};
          footer.fields['navigationVersion'] = '1';
        }
      }

      if (row.slug === 'about') {
        const mission = sections.find((section:any) => section.id === 'mission');
        const heading = mission?.fields?.['heading'];
        const body = mission?.fields?.['body'];
        if (mission && mission.cards.length === 0 && (heading || body)) {
          mission.cards = [{
            id: 'mission_c0',
            fields: { title: heading || 'Our Mission', body: body || '' }
          }];
        }
      }

      const content:PageContent = {
        id: row.slug,
        status: row.state === 'PUBLISHED' || row.publishedAt ? 'Published' : 'Draft',
        updatedAt: row.publishedAt || '',
        sections
      };
      const merged = mergeWithDefaults({
        published: { [row.slug]: content },
        drafts: {}
      }).published[row.slug] || content;
      const orderedSections:SectionContent[] = [];
      for (const sectionDefinition of definition.sections) {
        const section = merged.sections.find((candidate) => candidate.id === sectionDefinition.id);
        if (section) orderedSections.push(section);
      }
      merged.sections = orderedSections;
      return merged;
    } catch {
      return null;
    }
  }
  syncFromDatabase():void {
    forkJoin([...new Set(PAGES.map(page=>this.type(page.id)))].map(type=>this.list('/api/v1/content?locale=en&type='+type))).pipe(map(pages=>pages.flat())).subscribe({next:rows=>{
      const next=clone(this.state());for(const r of rows){const page=this.decode(r);if(page&&pageDef(page.id)){next.published[page.id]=page;next.drafts[page.id]=clone(page);}}
      this.state.set(next);this.hydrated.set(true);
    },error:e=>{this.error.set(this.message(e));this.hydrated.set(true);}});
  }
  loadDrafts():Observable<any[]> {return this.loadStaffContent().pipe(tap(rows=>{
    const next=clone(this.state());for(const r of rows){const page=this.decode(r);if(page&&pageDef(page.id))next.drafts[page.id]=page;}this.state.set(next);
  }));}
  pageDef(id:string){return pageDef(id);}
  updateDraft(id:string,mutator:(p:PageContent)=>PageContent){const next=clone(this.state());if(next.drafts[id]){next.drafts[id]=mutator(next.drafts[id]);next.drafts[id].status='Draft';this.state.set(next);}}
  private pageEdit(id:string):ContentRevisionEdit {
    const def=pageDef(id),page=this.drafts()[id];if(!def||!page)throw new Error('Unknown content page.');
    return {title:def.name,body:{schemaVersion:1,blocks:page.sections.map(s=>({type:'TEXT',text:JSON.stringify(s)}))},metadata:{metaTitle:def.name+' | Nigson',metaDescription:'Official '+def.name+' page'}};
  }
  private edit(edit:ContentRevisionEdit){return {...edit,metadata:{title:edit.metadata.metaTitle.slice(0,70),description:edit.metadata.metaDescription.slice(0,180),canonicalUrl:null,robots:'INDEX',alternates:[],structuredData:{}}};}
  saveContent(type:string,slug:string,edit:any):Observable<any> {
    this.error.set('');
    return this.loadStaffContent().pipe(switchMap(rows=>{
      const existing=rows.find(r=>r.type===type&&r.slug===slug&&r.locale==='en');
      return existing?this.http.post<any>(`/api/v1/staff/content/${existing.contentItemId}/revisions`,edit,{headers:this.headers(existing.itemVersion)}):this.http.post<any>('/api/v1/staff/content',{type,slug,locale:'en',...edit},{headers:this.headers()});
    }),catchError(e=>{this.error.set(this.message(e));return throwError(()=>e);}));
  }
  saveToDatabase(id:string):Observable<boolean>{return defer(()=>this.saveContent(this.type(id),id,this.edit(this.pageEdit(id)))).pipe(map(()=>true));}
  saveDraft(id:string):Observable<boolean>{return this.saveToDatabase(id);}
  fetchContent(type:string,slug:string):Observable<ContentDTO|null>{return this.http.get<ContentDTO>(`/api/v1/content/${type.toUpperCase()}/${encodeURIComponent(slug)}?locale=en`);}
  private step(revision:any,path:string,body:any):Observable<any>{return this.http.post<any>(`/api/v1/staff/content-revisions/${revision.id}/${path}`,body,{headers:this.headers(revision.version)});}
  publishContent(revision:any):Observable<any>{
    if(!this.canPublish())return throwError(()=>new Error('Publishing requires both Content Editor and Content Publisher access in the current CMS workflow. Save a draft instead.'));
    let result=of(revision);
    if(revision.state==='DRAFT')result=result.pipe(switchMap(r=>this.step(r,'review',{reason:'Submitted from admin content editor'})));
    if(['DRAFT','REVIEW'].includes(revision.state))result=result.pipe(switchMap(r=>this.step(r,'approval',{approve:true,reason:'Approved from admin content editor'})));
    return result.pipe(switchMap(r=>r.state==='PUBLISHED'?of(r):this.step(r,'publication',{action:'PUBLISH',reason:'Published from admin content editor'})));
  }
  withdrawContent(revision:any):Observable<any>{return this.step(revision,'publication',{action:'WITHDRAW',reason:'Withdrawn from admin content editor'});}
  executePublishPipeline(id:string,edit?:ContentRevisionEdit):Observable<boolean>{
    if(!this.canPublish())return throwError(()=>new Error('Publishing requires Content Editor and Content Publisher access. Save a draft instead.'));
    this.isPublishing.set(true);return defer(()=>this.saveContent(this.type(id),id,this.edit(edit||this.pageEdit(id)))).pipe(switchMap(r=>this.publishContent(r)),tap(()=>{
      const next=clone(this.state());next.published[id]=clone(next.drafts[id]);next.published[id].status='Published';next.drafts[id].status='Published';this.state.set(next);
    }),map(()=>true),catchError(e=>{this.error.set(this.message(e));return throwError(()=>e);}),finalize(()=>this.isPublishing.set(false)));
  }
  getPageSections(id:string){
    const preview=typeof window!=='undefined'&&window.location.search.includes('preview=true');
    const page=computed(()=>preview?this.drafts()[id]:this.published()[id]);
    return {order:computed(()=>page()?.sections.map(s=>s.id)||[]),get:(sectionId:string):SectionApi=>{
      const s=page()?.sections.find(s=>s.id===sectionId);return {id:sectionId,visible:s?.visible??false,t:key=>s?.fields[key]||'',cards:<T>(mapper:(f:Record<string,string>,i:number)=>T)=>(s?.cards||[]).map((c,i)=>mapper(c.fields,i))};
    }};
  }
  loadBlogs():Observable<any[]>{return this.loadStaffContent().pipe(map(rows=>rows.filter(r=>r.type==='BLOG').map(r=>this.blog(r))));}
  private blog(r:any){const extra=r.metadata?.structuredData||{};return {...extra,id:r.contentItemId,revision:r,title:r.title,slug:r.slug,status:r.state==='PUBLISHED'?'Published':'Draft',body:(r.body?.blocks||[]).filter((b:any)=>b.type==='TEXT').map((b:any)=>b.text).join('\n\n'),tag:extra.tag||'',author:extra.author||'',date:r.publishedAt||extra.date||'',excerpt:extra.excerpt||'',image:extra.image||''};}
  saveBlog(post:any):Observable<any>{
    if(post.status==='Published'&&!this.canPublish())return throwError(()=>new Error('Publishing requires Content Editor and Content Publisher access. Save a draft instead.'));
    const cleanTitle = (post.title || 'Untitled Article').trim();
    const cleanSlug = (post.slug || cleanTitle).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const cleanExcerpt = (post.excerpt || cleanTitle || 'Article summary.').trim();
    const cleanBody = (post.body || post.excerpt || cleanTitle || 'Article content.').trim();
    const metaTitle = cleanTitle.slice(0, 70).trim() || 'Article';
    const metaDesc = (cleanExcerpt || cleanTitle).slice(0, 180).trim() || 'Article overview';

    const edit={
      title: cleanTitle,
      body:{
        schemaVersion: 1,
        blocks: [{ type: 'TEXT', text: cleanBody }]
      },
      metadata:{
        title: metaTitle,
        description: metaDesc,
        robots: 'INDEX',
        canonicalUrl: null,
        alternates: [],
        structuredData:{
          tag: (post.tag || 'Industry').trim(),
          author: (post.author || 'Nigson Team').trim(),
          excerpt: cleanExcerpt,
          image: (post.image || '/assets/blog-market.jpg').trim(),
          date: (post.date || new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' })).trim()
        }
      }
    };
    return this.saveContent('BLOG', cleanSlug, edit).pipe(
      switchMap(r => post.status === 'Published' ? this.publishContent(r) : of(r)),
      map(r => this.blog(r))
    );
  }
}
