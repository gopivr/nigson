import '@angular/compiler';
import {Injector} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {of} from 'rxjs';
import {describe,it,expect,vi} from 'vitest';
import {MarketSettingsService,StaffMarket,marketForm,marketUpdateBody,enableBlockers,nairaAmount} from './market-settings.service';
import {canAccessSection,staffPathSection} from './staff-access';

const draft:StaffMarket={id:'m1',code:'NG',name:'Nigeria',currency:'NGN',enabled:false,destinations:[{countryCode:'NG',addressRules:{schemaVersion:1,requiredFields:[],postalPattern:null,regionCodes:[]},deliveryEnabled:false}],taxPolicy:{},returnsPolicyRevision:null,retailPriceBookId:null,policyRevision:1,version:3};

function setup(){
 const http={get:vi.fn((url:string)=>of(url==='/api/v1/staff/markets'?[draft]:{items:[],totalPages:1})),post:vi.fn((url:string)=>of(url.endsWith('/activation')?{id:'b1',version:1}:{id:'b1',version:0})),put:vi.fn(()=>of({...draft,version:4}))};
 const injector=Injector.create({providers:[{provide:HttpClient,useValue:http},{provide:MarketSettingsService,useFactory:()=>new MarketSettingsService()}]});
 return {service:injector.get(MarketSettingsService),http};
}

describe('Market settings',()=>{
 it('prefills no tax approval for an empty draft policy',()=>{
  const form=marketForm(draft);
  expect(form.taxRate).toBe('');expect(form.taxApprovalReference).toBe('');expect(form.returnsPolicyRevision).toBe('');expect(form.enabled).toBe(false);
 });

 it('builds the closed API-030 body with typed tax, NG address rules and other destinations preserved',()=>{
  const market={...draft,destinations:[...draft.destinations,{countryCode:'GH',addressRules:{schemaVersion:1 as const,requiredFields:[],postalPattern:null,regionCodes:[]},deliveryEnabled:false}]};
  const form={...marketForm(market),taxMode:'EXCLUSIVE' as const,taxRate:'0.075',taxApprovalReference:'Finance memo 2026-11',returnsPolicyRevision:'returns-v1',deliveryEnabled:true,enabled:true,regionCodes:'LA, FC',postalPattern:'^[0-9]{6}$'};
  const body=marketUpdateBody(form,market);
  expect(Object.keys(body).sort()).toEqual(['currency','destinations','enabled','name','returnsPolicyRevision','taxPolicy']);
  expect(body.taxPolicy).toEqual({schemaVersion:1,mode:'EXCLUSIVE',rate:'0.075',rounding:'HALF_UP',approvalReference:'Finance memo 2026-11'});
  expect(body.destinations).toEqual([market.destinations[1],{countryCode:'NG',addressRules:{schemaVersion:1,requiredFields:[],postalPattern:'^[0-9]{6}$',regionCodes:['LA','FC']},deliveryEnabled:true}]);
 });

 it('rejects invented or malformed policy before sending',()=>{
  const base={...marketForm(draft),taxRate:'0.075',taxApprovalReference:'ref',returnsPolicyRevision:'r1'};
  expect(()=>marketUpdateBody({...base,taxRate:'7.5'},draft)).toThrow(/decimal fraction/);
  expect(()=>marketUpdateBody({...base,taxApprovalReference:' '},draft)).toThrow(/approval reference/);
  expect(()=>marketUpdateBody({...base,returnsPolicyRevision:''},draft)).toThrow(/returns policy/);
  expect(()=>marketUpdateBody({...base,taxMode:'NONE'},draft)).toThrow(/rate 0/);
  expect(()=>marketUpdateBody({...base,regionCodes:'LA,LA'},draft)).toThrow(/distinct/);
 });

 it('lists what still blocks enabling',()=>{
  expect(enableBlockers(marketForm(draft),draft,undefined)).toHaveLength(4);
  const ready={...marketForm(draft),taxRate:'0.075',taxApprovalReference:'ref',returnsPolicyRevision:'r1',deliveryEnabled:true};
  expect(enableBlockers(ready,{...draft,retailPriceBookId:'b1'},{id:'b1',code:'c',active:true,effectiveFrom:'',entries:[]})).toEqual([]);
 });

 it('creates, activates and links a retail book with If-Match on the market',async()=>{
  const {service,http}=setup();
  const market=await service.market();
  await service.createAndLinkBook(market,[{skuId:'s1',amount:'18500'}],'Approved launch retail prices');
  expect(http.post.mock.calls[0][1]).toMatchObject({currency:'NGN',segment:'RETAIL',entries:[{skuId:'s1',minimumQuantity:'1',unitAmount:'18500.00'}]});
  expect(http.post.mock.calls[1][0]).toBe('/api/v1/staff/price-books/b1/activation');
  expect(http.post.mock.calls[1][2].headers.get('If-Match')).toBe('"0"');
  expect(http.put.mock.calls[0][0]).toBe('/api/v1/staff/markets/m1/retail-price-book');
  expect(http.put.mock.calls[0][2].headers.get('If-Match')).toBe('"3"');
 });

 it('validates prices and reasons before any request',async()=>{
  const {service,http}=setup();
  await expect(service.createAndLinkBook(draft,[{skuId:'s1',amount:'0'}],'Approved launch retail prices')).rejects.toThrow(/greater than 0/);
  await expect(service.createAndLinkBook(draft,[{skuId:'s1',amount:'10'}],'short')).rejects.toThrow(/10 to 300/);
  await expect(service.createAndLinkBook(draft,[{skuId:'s1',amount:'10'},{skuId:'s1',amount:'11'}],'Approved launch retail prices')).rejects.toThrow(/once/);
  expect(http.post).not.toHaveBeenCalled();
  expect(nairaAmount('1739.5')).toBe('1739.50');
 });

 it('is an Admin-only section',()=>{
  expect(staffPathSection('/admin/markets')).toBe('markets');
  expect(canAccessSection(['ADMIN'],'markets')).toBe(true);
  for(const role of ['SALES','OPERATIONS','FINANCE','CONTENT_EDITOR','CONTENT_PUBLISHER','ANALYST','CUSTOMER'])expect(canAccessSection([role],'markets')).toBe(false);
 });
});

describe('Catalogue metadata setup',()=>{
 it('matches the API-135 bounds and the division the product editor sends',async()=>{
  const {CATALOGUE_METADATA,CATALOGUE_DIVISION}=await import('./catalogue-metadata');
  expect(CATALOGUE_DIVISION).toBe('ELECTRONICS');
  const division=CATALOGUE_METADATA.divisions[0];
  expect(division.code).toBe(CATALOGUE_DIVISION);
  expect(division.attributes.length).toBeLessThanOrEqual(50);
  expect(new Set(division.attributes.map(a=>a.key)).size).toBe(division.attributes.length);
  for(const a of division.attributes){expect(a.key).toMatch(/^[a-z][a-z0-9_]{0,79}$/);expect(['TEXT','TEXT_ARRAY']).toContain(a.type);}
  expect(CATALOGUE_METADATA.units.map(u=>u.code)).toContain('unit');
 });

 it('creates the key with If-Match 0 and treats an existing revision as already set up',async()=>{
  const {service,http}=setup();
  (http as any).put=vi.fn(()=>of({key:'catalogue.metadata',revision:1,active:true,version:1}));
  expect(await service.activateCatalogueMetadata('Activate catalogue fields for stage')).toBe(true);
  const call=(http as any).put.mock.calls[0];
  expect(call[0]).toBe('/api/v1/commerce/staff/configuration/catalogue.metadata');
  expect(call[1]).toMatchObject({active:true,value:{schemaVersion:1}});
  expect(call[2].headers.get('If-Match')).toBe('"0"');
  const {throwError}=await import('rxjs');
  (http as any).put=vi.fn(()=>throwError(()=>({status:412})));
  expect(await service.activateCatalogueMetadata('Activate catalogue fields for stage')).toBe(false);
  await expect(service.activateCatalogueMetadata('short')).rejects.toThrow(/10 to 500/);
 });
});

describe('Draft delivery rule',()=>{
 it('explains that delivery needs the market enabled before sending a draft save',()=>{
  const form={...marketForm(draft),taxRate:'0.075',taxApprovalReference:'ref',returnsPolicyRevision:'r1',deliveryEnabled:true,enabled:false};
  expect(()=>marketUpdateBody(form,draft)).toThrow(/together with enabling/);
  expect(marketUpdateBody({...form,deliveryEnabled:false},draft).destinations[0].deliveryEnabled).toBe(false);
  expect(marketUpdateBody({...form,enabled:true},draft).enabled).toBe(true);
 });
});
