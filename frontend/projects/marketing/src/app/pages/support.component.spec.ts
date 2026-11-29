import '@angular/compiler';
import { Injector } from '@angular/core';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CmsService } from 'shared-ui';
import { SupportComponent } from './support.component';

describe('Support page CMS content', () => {
  it.each([
    { slug: 'shipping', details: 'information', actions: 'actions' },
    { slug: 'returns', details: 'information', actions: 'actions' },
    { slug: 'faqs', details: 'questions', actions: 'cta' },
    { slug: 'help', details: 'channels', actions: 'cta' },
  ])('loads CMS sections for $slug', ({ slug, details, actions }) => {
    const sectionIds: string[] = [];
    const cms = {
      getPageSections: vi.fn(() => ({
        get: (sectionId: string) => {
          sectionIds.push(sectionId);
          return {
            visible: true,
            t: (key: string) => `${sectionId}:${key}`,
            cards: (mapper: (fields: Record<string, string>, index: number) => { title: string; body: string }) =>
              [mapper({ title: `${sectionId}:title`, body: `${sectionId}:body` }, 0)],
          };
        },
      })),
    };
    const injector = Injector.create({
      providers: [
        { provide: CmsService, useValue: cms },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ page: slug })) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: SupportComponent, useFactory: () => new SupportComponent() },
      ],
    });

    const component = injector.get(SupportComponent);
    const content = component.content();

    expect(cms.getPageSections).toHaveBeenCalledWith(slug);
    expect(sectionIds).toEqual([details, 'hero', actions]);
    expect(content?.hero.t('heading')).toBe('hero:heading');
    expect(content?.cards[0]).toEqual({ heading: `${details}:title`, body: `${details}:body` });
  });
});
