import type { PageDef } from '../cms-page.model';
import { F, cardTitleBody } from '../cms-page.model';

export const careersPage: PageDef = {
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
          { key: "submitErrorText", label: "Submission error message", type: "text" },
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
          submitErrorText: "Application could not be submitted. Please try again.",
        },
      },
    ],
  };
