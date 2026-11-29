import type { PageDef } from '../cms-page.model';
import { F, cardTitleBody } from '../cms-page.model';

export const shippingPage: PageDef = {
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
  };
