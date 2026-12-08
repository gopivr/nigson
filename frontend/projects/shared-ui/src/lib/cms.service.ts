import { Injectable, signal, computed, inject, NgZone } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, switchMap, map, catchError, tap, defer, throwError, finalize } from 'rxjs';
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


import type { PageContent, PageDef, SectionContent, SectionDef } from './cms-page.model';
import { PAGES, pageDef } from './cms-pages';
export type { CmsCard, FieldDef, FieldType, PageContent, PageDef, SectionContent, SectionDef } from './cms-page.model';
export { PAGES, pageDef, sectionDef } from './cms-pages';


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
  /** Content types fetched (or in flight); a page loads only its own type on first use. */
  private readonly loadedTypes=new Set<string>();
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
        .map((block:any) => JSON.parse(block.text))
        .map((s:any) => ({ ...s, cards: Array.isArray(s.cards) ? s.cards : [] }));
      if (!sections.length || !sections.every((section:any) => section.id && section.fields)) return null;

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
  /** Load published content for the given types (default: every page type), skipping types already loaded. */
  syncFromDatabase(types:string[]=[...new Set(PAGES.map(page=>this.type(page.id)))]):void {
    for(const type of types){
      if(this.loadedTypes.has(type))continue;
      this.loadedTypes.add(type);
      this.list('/api/v1/content?locale=en&type='+type).subscribe({next:rows=>{
        const next=clone(this.state());for(const r of rows){const page=this.decode(r);if(page&&pageDef(page.id)){next.published[page.id]=page;next.drafts[page.id]=clone(page);}}
        this.state.set(next);this.hydrated.set(true);
      },error:e=>{this.loadedTypes.delete(type);this.error.set(this.message(e));this.hydrated.set(true);}});
    }
  }
  loadDrafts():Observable<any[]> {this.syncFromDatabase();return this.loadStaffContent().pipe(tap(rows=>{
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
    this.syncFromDatabase([this.type(id)]);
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
