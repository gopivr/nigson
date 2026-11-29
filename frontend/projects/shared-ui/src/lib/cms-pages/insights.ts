import type { PageDef } from '../cms-page.model';
import { F, cardTitleBody } from '../cms-page.model';

export const insightsPage: PageDef = {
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
  };
