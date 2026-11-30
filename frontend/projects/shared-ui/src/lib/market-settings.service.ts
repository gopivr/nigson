import {Injectable,inject} from '@angular/core';
import {HttpClient,HttpHeaders} from '@angular/common/http';
import {firstValueFrom} from 'rxjs';
import {CATALOGUE_METADATA} from './catalogue-metadata';

export type TaxMode='NONE'|'EXCLUSIVE'|'INCLUSIVE';
export type AddressField='RECIPIENT'|'PHONE'|'LINE1'|'CITY'|'REGION'|'POSTAL_CODE';
export const ADDRESS_FIELDS:readonly AddressField[]=['RECIPIENT','PHONE','LINE1','CITY','REGION','POSTAL_CODE'];

export interface AddressRules { schemaVersion:1; requiredFields:AddressField[]; postalPattern:string|null; regionCodes:string[]; }
export interface MarketDestination { countryCode:string; addressRules:AddressRules; deliveryEnabled:boolean; }
export interface TaxPolicy { schemaVersion:1; mode:TaxMode; rate:string; rounding:'HALF_UP'; approvalReference:string; }
export interface StaffMarket {
 id:string; code:string; name:string; currency:string; enabled:boolean; destinations:MarketDestination[];
 taxPolicy:TaxPolicy|Record<string,never>; returnsPolicyRevision:string|null; retailPriceBookId:string|null; policyRevision:number; version:number;
}
export interface RetailBookSummary { id:string; code:string; active:boolean; effectiveFrom:string; effectiveUntil?:string|null; entries:{skuId:string;minimumQuantity:string;unitAmount:string}[]; }
export interface SkuOption { skuId:string; label:string; }

/** Form values exactly as the admin enters them; nothing is defaulted into an approval. */
export interface MarketForm {
 name:string; enabled:boolean;
 taxMode:TaxMode; taxRate:string; taxApprovalReference:string;
 returnsPolicyRevision:string;
 deliveryEnabled:boolean; requiredFields:AddressField[]; postalPattern:string; regionCodes:string;
}

export function marketForm(market:StaffMarket):MarketForm {
 const tax=market.taxPolicy as Partial<TaxPolicy>;
 const ng=market.destinations.find(d=>d.countryCode==='NG');
 return {
  name:market.name, enabled:market.enabled,
  taxMode:(tax.mode as TaxMode)??'EXCLUSIVE', taxRate:tax.rate??'', taxApprovalReference:tax.approvalReference??'',
  returnsPolicyRevision:market.returnsPolicyRevision??'',
  deliveryEnabled:ng?.deliveryEnabled??false,
  requiredFields:ng?.addressRules.requiredFields??['RECIPIENT','PHONE','LINE1','CITY'],
  postalPattern:ng?.addressRules.postalPattern??'', regionCodes:(ng?.addressRules.regionCodes??[]).join(', ')
 };
}

/** Builds the closed API-030 body; throws a user-facing message for invalid input. */
export function marketUpdateBody(form:MarketForm,market:StaffMarket){
 const name=form.name.trim();
 if(name.length<1||name.length>100)throw new Error('Enter a market name of up to 100 characters.');
 const rate=form.taxRate.trim();
 if(rate.length>20||!/^(0(\.[0-9]{1,18})?|1(\.0{1,18})?)$/.test(rate))throw new Error('Enter the tax rate as a decimal fraction between 0 and 1, for example 0.075 for 7.5%.');
 if(form.taxMode==='NONE'&&Number(rate)!==0)throw new Error('A NONE tax mode must use rate 0.');
 const approval=form.taxApprovalReference.trim();
 if(approval.length<1||approval.length>120)throw new Error('Enter the tax approval reference (who approved this rate, and where it is recorded).');
 const returns=form.returnsPolicyRevision.trim();
 if(returns.length<1||returns.length>80)throw new Error('Enter the returns policy revision (up to 80 characters).');
 const postal=form.postalPattern.trim();
 if(postal.length>120)throw new Error('The postal code pattern can be at most 120 characters.');
 const regions=form.regionCodes.split(',').map(r=>r.trim()).filter(Boolean);
 if(new Set(regions).size!==regions.length||regions.length>100||regions.some(r=>r.length>100))throw new Error('Region codes must be distinct, at most 100 of up to 100 characters each.');
 if(!form.enabled&&!market.enabled&&form.deliveryEnabled)throw new Error('Delivery to Nigeria can only be switched on together with enabling the market. Tick "Market enabled" as well, or untick delivery to save a draft.');
 const fields=ADDRESS_FIELDS.filter(f=>form.requiredFields.includes(f));
 // Other destinations are preserved unchanged; only NG is edited here.
 const others=market.destinations.filter(d=>d.countryCode!=='NG');
 return {
  name,currency:market.currency,enabled:form.enabled,
  destinations:[...others,{countryCode:'NG',addressRules:{schemaVersion:1,requiredFields:fields,postalPattern:postal||null,regionCodes:regions},deliveryEnabled:form.deliveryEnabled}],
  taxPolicy:{schemaVersion:1,mode:form.taxMode,rate,rounding:'HALF_UP',approvalReference:approval},
  returnsPolicyRevision:returns
 };
}

/** What still blocks enabling, in the order Commerce checks it. */
export function enableBlockers(form:MarketForm,market:StaffMarket,book:RetailBookSummary|undefined):string[] {
 const out:string[]=[];
 if(!market.retailPriceBookId)out.push('Link an active NGN retail price book.');
 else if(!book?.active)out.push('The linked retail price book is not active.');
 if(!form.taxRate.trim()||!form.taxApprovalReference.trim())out.push('Set the tax mode, rate and approval reference.');
 if(!form.returnsPolicyRevision.trim())out.push('Set the returns policy revision.');
 if(!form.deliveryEnabled)out.push('Enable delivery to Nigeria (NG).');
 return out;
}

export function nairaAmount(value:string):string {
 const text=value.trim();
 if(!/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,2})?$/.test(text)||Number(text)<=0)throw new Error('Enter each price in naira, greater than 0, with at most two decimal places.');
 const [whole,fraction='']=text.split('.');
 return whole+'.'+fraction.padEnd(2,'0');
}

@Injectable({providedIn:'root'})
export class MarketSettingsService {
 private http=inject(HttpClient);
 private headers(version?:number){
  let headers=new HttpHeaders({'Idempotency-Key':crypto.randomUUID()});
  if(version!==undefined)headers=headers.set('If-Match','"'+version+'"');
  return headers;
 }
 async market(code='NG'):Promise<StaffMarket> {
  const rows=await firstValueFrom(this.http.get<StaffMarket[]>('/api/v1/staff/markets'));
  const market=rows.find(row=>row.code===code);
  if(!market)throw new Error('The '+code+' market does not exist in Commerce.');
  return market;
 }
 async retailBooks():Promise<RetailBookSummary[]> {
  const books:RetailBookSummary[]=[];
  for(let page=0;page<100;page++){
   const result=await firstValueFrom(this.http.get<any>('/api/v1/staff/price-books',{params:{segment:'RETAIL',currency:'NGN',page:String(page),size:'100',sort:'effectiveFrom,desc'}}));
   books.push(...(result.items??[]));
   if(page+1>=result.totalPages)break;
  }
  return books;
 }
 /** Product SKUs for the first price book. Listing products needs the Content Editor role. */
 async skus():Promise<SkuOption[]> {
  const options:SkuOption[]=[];
  for(let page=0;page<100;page++){
   const result=await firstValueFrom(this.http.get<any>('/api/v1/staff/products',{params:{page:String(page),size:'100'}}));
   for(const product of result.items??[])for(const sku of product.skus??[])options.push({skuId:sku.id,label:product.name+' — '+sku.code+(sku.variantName?' ('+sku.variantName+')':'')});
   if(page+1>=result.totalPages)break;
  }
  return options;
 }
 save(market:StaffMarket,form:MarketForm):Promise<StaffMarket> {
  return firstValueFrom(this.http.put<StaffMarket>('/api/v1/staff/markets/'+market.id,marketUpdateBody(form,market),{headers:this.headers(market.version)}));
 }
 /** Creates and activates an NGN retail book, then links it to the market. */
 async createAndLinkBook(market:StaffMarket,prices:{skuId:string;amount:string}[],reason:string):Promise<StaffMarket> {
  if(prices.length<1||prices.length>100)throw new Error('Add between 1 and 100 SKU prices.');
  if(new Set(prices.map(p=>p.skuId)).size!==prices.length)throw new Error('Each SKU can be priced once.');
  const why=reason.trim();
  if(why.length<10||why.length>300)throw new Error('Give a reason of 10 to 300 characters.');
  const entries=prices.map(p=>({skuId:p.skuId,minimumQuantity:'1',unitAmount:nairaAmount(p.amount)}));
  const draft=await firstValueFrom(this.http.post<any>('/api/v1/staff/price-books',{code:'NG-RETAIL-'+crypto.randomUUID(),currency:'NGN',segment:'RETAIL',effectiveFrom:new Date().toISOString(),entries},{headers:this.headers()}));
  await firstValueFrom(this.http.post('/api/v1/staff/price-books/'+draft.id+'/activation',{reason:why},{headers:this.headers(draft.version)}));
  return this.linkBook(market,draft.id,why);
 }
 linkBook(market:StaffMarket,priceBookId:string,reason:string):Promise<StaffMarket> {
  const why=reason.trim();
  if(why.length<10||why.length>300)throw new Error('Give a reason of 10 to 300 characters.');
  return firstValueFrom(this.http.put<StaffMarket>('/api/v1/staff/markets/'+market.id+'/retail-price-book',{priceBookId,reason:why},{headers:this.headers(market.version)}));
 }
 /**
  * First activation of catalogue.metadata (API-135, If-Match "0"). Returns false when the key
  * already has a revision (412): it was set up before and is left unchanged.
  */
 async activateCatalogueMetadata(reason:string):Promise<boolean> {
  const why=reason.trim();
  if(why.length<10||why.length>500)throw new Error('Give a reason of 10 to 500 characters.');
  try{
   await firstValueFrom(this.http.put('/api/v1/commerce/staff/configuration/catalogue.metadata',{value:CATALOGUE_METADATA,active:true,reason:why},{headers:this.headers(0)}));
   return true;
  }catch(error:any){if(error?.status===412)return false;throw error;}
 }
}
