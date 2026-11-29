import type { PageDef } from '../cms-page.model';
import { F, cardTitleBody } from '../cms-page.model';

export const faqsPage: PageDef = {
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
  };
