import type { PageDef } from '../cms-page.model';
import { F, cardTitleBody } from '../cms-page.model';

export const helpPage: PageDef = {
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
  };
