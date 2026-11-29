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

export const F = {
  eyebrow: { key: "eyebrow", label: "Eyebrow", type: "text" } as FieldDef,
  heading: { key: "heading", label: "Heading", type: "text" } as FieldDef,
  body: { key: "body", label: "Description", type: "textarea" } as FieldDef,
  image: { key: "image", label: "Image", type: "image" } as FieldDef,
  btnLabel: { key: "btnLabel", label: "Button label", type: "text" } as FieldDef,
  btnLink: { key: "btnLink", label: "Button link", type: "link" } as FieldDef,
};

export const cardTitleBody: FieldDef[] = [
  { key: "title", label: "Title", type: "text" },
  { key: "body", label: "Description", type: "textarea" },
];
