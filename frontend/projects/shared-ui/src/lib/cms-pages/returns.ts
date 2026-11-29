import type { PageDef } from '../cms-page.model';
import { F, cardTitleBody } from '../cms-page.model';

export const returnsPage: PageDef = {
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
  };
