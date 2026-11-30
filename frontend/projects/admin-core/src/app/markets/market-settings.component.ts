import {Component,OnInit,computed,inject,signal} from '@angular/core';
import {CommonModule} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {
 AdminHeadingComponent,SessionService,MarketSettingsService,StaffMarket,MarketForm,RetailBookSummary,SkuOption,
 ADDRESS_FIELDS,AddressField,marketForm,enableBlockers,CATALOGUE_DIVISION,CATALOGUE_METADATA
} from 'shared-ui';

/** NG market configuration: tax, returns, delivery rules, retail price book and enablement (ADMIN). */
@Component({
 selector:'app-admin-market-settings',
 standalone:true,
 imports:[CommonModule,FormsModule,AdminHeadingComponent],
 template:`
  <lib-admin-heading title="Market settings" subtitle="Nigeria (NG) selling configuration"></lib-admin-heading>

  <p *ngIf="loading()" class="text-sm text-muted-ink">Loading market…</p>
  <p *ngIf="error()" role="alert" class="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{{ error() }}</p>
  <p *ngIf="notice()" role="status" class="mb-4 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">{{ notice() }}</p>

  <ng-container *ngIf="market() as m">
   <div class="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-hairline bg-white p-5 shadow-sm">
    <span class="text-sm font-bold text-ink">{{ m.name }} ({{ m.code }}, {{ m.currency }})</span>
    <span class="rounded-lg px-2.5 py-1 text-xs font-semibold" [class]="m.enabled ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'">{{ m.enabled ? 'Enabled' : 'Disabled' }}</span>
    <span class="text-xs text-muted-ink">Policy revision {{ m.policyRevision }} · version {{ m.version }}</span>
   </div>

   <!-- Catalogue setup -->
   <section class="mb-6 rounded-2xl border border-hairline bg-white p-5 shadow-sm">
    <h2 class="mb-1 text-base font-bold text-ink">Catalogue setup</h2>
    <p class="mb-3 text-sm text-muted-ink">Products can only be created after the catalogue metadata is activated once: SKUs sold by the whole unit, and the {{ division }} division with the {{ attributeCount }} specification fields the product editor uses.</p>
    <label class="block text-sm">Reason
     <input [(ngModel)]="catalogueReason" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm" placeholder="Activate catalogue fields used by the product editor">
    </label>
    <button type="button" (click)="setupCatalogue()" [disabled]="busy()" class="mt-3 h-10 rounded-xl border border-hairline px-4 text-sm font-bold disabled:opacity-50">Activate catalogue metadata</button>
   </section>

   <!-- 1. Retail price book -->
   <section class="mb-6 rounded-2xl border border-hairline bg-white p-5 shadow-sm">
    <h2 class="mb-1 text-base font-bold text-ink">1. Retail price book</h2>
    <p class="mb-4 text-sm text-muted-ink">The market sells only SKUs priced in an active NGN retail book. Linking a book does not enable the market.</p>
    <p class="mb-3 text-sm">Linked book: <strong>{{ linkedBook()?.code || 'none' }}</strong>
     <span *ngIf="linkedBook() as b"> · {{ b.active ? 'active' : 'inactive' }} · {{ b.entries.length }} SKU price(s)</span></p>

    <div *ngIf="otherBooks().length" class="mb-4 flex flex-wrap items-end gap-3">
     <label class="text-sm">Link an existing active book
      <select [(ngModel)]="selectedBook" class="mt-1 block rounded-xl border border-hairline px-3 py-2 text-sm">
       <option value="">Select…</option>
       <option *ngFor="let b of otherBooks()" [value]="b.id">{{ b.code }} ({{ b.entries.length }} SKUs)</option>
      </select>
     </label>
     <button type="button" (click)="link()" [disabled]="busy() || !selectedBook" class="h-10 rounded-xl border border-hairline px-4 text-sm font-bold disabled:opacity-50">Link book</button>
    </div>

    <details class="rounded-xl border border-hairline p-4">
     <summary class="cursor-pointer text-sm font-bold">Create a new retail book</summary>
     <p *ngIf="skuError()" class="mt-3 text-sm text-amber-800">{{ skuError() }}</p>
     <div *ngFor="let row of prices; let i = index" class="mt-3 flex flex-wrap items-end gap-3">
      <label class="text-sm">SKU
       <select [(ngModel)]="row.skuId" class="mt-1 block min-w-[260px] rounded-xl border border-hairline px-3 py-2 text-sm">
        <option value="">Select…</option>
        <option *ngFor="let s of skus()" [value]="s.skuId">{{ s.label }}</option>
       </select>
      </label>
      <label class="text-sm">Unit price (₦)
       <input [(ngModel)]="row.amount" inputmode="decimal" class="mt-1 block w-40 rounded-xl border border-hairline px-3 py-2 text-sm" placeholder="18500.00">
      </label>
      <button type="button" (click)="prices.splice(i,1)" class="h-10 rounded-xl px-3 text-sm text-red-700">Remove</button>
     </div>
     <button type="button" (click)="prices.push({skuId:'',amount:''})" [disabled]="!skus().length || prices.length >= 100" class="mt-3 h-9 rounded-xl border border-hairline px-3 text-sm disabled:opacity-50">Add SKU price</button>
     <label class="mt-4 block text-sm">Reason
      <input [(ngModel)]="bookReason" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm" placeholder="Approved launch retail prices (reference)">
     </label>
     <button type="button" (click)="createBook()" [disabled]="busy()" class="mt-4 h-10 rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:opacity-50">Create, activate and link</button>
    </details>
   </section>

   <!-- 2. Policy and enablement -->
   <form (ngSubmit)="save()" class="rounded-2xl border border-hairline bg-white p-5 shadow-sm">
    <h2 class="mb-1 text-base font-bold text-ink">2. Tax, returns and delivery</h2>
    <p class="mb-4 text-sm text-muted-ink">Enter the values your business approved. Nothing here is pre-filled as an approval.</p>
    <div class="grid gap-4 md:grid-cols-2">
     <label class="text-sm">Market name
      <input [(ngModel)]="form.name" name="name" maxlength="100" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
     </label>
     <label class="text-sm">Tax mode
      <select [(ngModel)]="form.taxMode" name="taxMode" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
       <option value="EXCLUSIVE">Exclusive (added to prices)</option>
       <option value="INCLUSIVE">Inclusive (prices include tax)</option>
       <option value="NONE">None</option>
      </select>
     </label>
     <label class="text-sm">Tax rate (decimal fraction, e.g. 0.075 = 7.5%)
      <input [(ngModel)]="form.taxRate" name="taxRate" maxlength="20" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
     </label>
     <label class="text-sm">Tax approval reference
      <input [(ngModel)]="form.taxApprovalReference" name="taxApproval" maxlength="120" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
     </label>
     <label class="text-sm">Returns policy revision
      <input [(ngModel)]="form.returnsPolicyRevision" name="returns" maxlength="80" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
     </label>
     <label class="flex items-center gap-2 text-sm">
      <input type="checkbox" [(ngModel)]="form.deliveryEnabled" name="delivery"> Deliver to Nigeria (NG)
     </label>
    </div>

    <fieldset class="mt-4">
     <legend class="text-sm font-bold">NG address rules — required fields</legend>
     <label *ngFor="let f of fields" class="mr-4 inline-flex items-center gap-2 text-sm">
      <input type="checkbox" [checked]="form.requiredFields.includes(f)" (change)="toggleField(f)"> {{ f }}
     </label>
    </fieldset>
    <div class="mt-4 grid gap-4 md:grid-cols-2">
     <label class="text-sm">Postal code pattern (optional regular expression)
      <input [(ngModel)]="form.postalPattern" name="postal" maxlength="120" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
     </label>
     <label class="text-sm">Allowed region codes (optional, comma-separated)
      <input [(ngModel)]="form.regionCodes" name="regions" class="mt-1 block w-full rounded-xl border border-hairline px-3 py-2 text-sm">
     </label>
    </div>

    <div class="mt-6 rounded-xl bg-surface p-4">
     <label class="flex items-center gap-2 text-sm font-bold">
      <input type="checkbox" [(ngModel)]="form.enabled" name="enabled"> Market enabled (selling)
     </label>
     <ul *ngIf="form.enabled && blockers().length" class="mt-2 list-disc pl-5 text-sm text-amber-800">
      <li *ngFor="let b of blockers()">{{ b }}</li>
     </ul>
    </div>
    <button type="submit" [disabled]="busy()" class="mt-4 h-10 rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:opacity-50">Save market</button>
   </form>
  </ng-container>
 `
})
export class AdminMarketSettingsComponent implements OnInit {
 private service=inject(MarketSettingsService);
 private session=inject(SessionService);
 readonly fields=ADDRESS_FIELDS;
 readonly division=CATALOGUE_DIVISION;
 readonly attributeCount=CATALOGUE_METADATA.divisions[0].attributes.length;
 catalogueReason='';
 market=signal<StaffMarket|null>(null);
 books=signal<RetailBookSummary[]>([]);
 skus=signal<SkuOption[]>([]);
 loading=signal(true);busy=signal(false);
 error=signal('');notice=signal('');skuError=signal('');
 form:MarketForm=marketForm({id:'',code:'',name:'',currency:'NGN',enabled:false,destinations:[],taxPolicy:{},returnsPolicyRevision:null,retailPriceBookId:null,policyRevision:0,version:0});
 prices:{skuId:string;amount:string}[]=[{skuId:'',amount:''}];
 bookReason='';selectedBook='';
 linkedBook=computed(()=>this.books().find(b=>b.id===this.market()?.retailPriceBookId));
 otherBooks=computed(()=>this.books().filter(b=>b.active&&b.id!==this.market()?.retailPriceBookId));

 blockers(){const m=this.market();return m?enableBlockers(this.form,m,this.linkedBook()):[];}

 async ngOnInit(){await this.reload();}

 async reload(){
  this.loading.set(true);this.error.set('');
  try{
   const [market,books]=await Promise.all([this.service.market(),this.service.retailBooks()]);
   this.market.set(market);this.books.set(books);this.form=marketForm(market);
  }catch(e){this.error.set(this.message(e));}
  finally{this.loading.set(false);}
  if(!this.skus().length){
   try{this.skus.set(await this.service.skus());if(!this.skus().length)this.skuError.set('No products exist yet. Create products before pricing them.');}
   catch{this.skuError.set(this.session.roles().includes('CONTENT_EDITOR')?'Products could not be loaded.':'Listing products needs the Content Editor role. Add it under Users, then sign in again.');}
  }
 }

 async setupCatalogue(){
  await this.run(async()=>await this.service.activateCatalogueMetadata(this.catalogueReason)
   ?'Catalogue metadata activated. You can now create products.'
   :'Catalogue metadata was already set up; nothing was changed.');
 }

 toggleField(field:AddressField){
  this.form.requiredFields=this.form.requiredFields.includes(field)?this.form.requiredFields.filter(f=>f!==field):[...this.form.requiredFields,field];
 }

 async save(){await this.run(async m=>{if(this.form.enabled&&!m.enabled){const missing=this.blockers();if(missing.length)throw new Error('The market cannot be enabled yet: '+missing.join(' '));}await this.service.save(m,this.form);return this.form.enabled&&!m.enabled?'Market enabled.':'Market saved.';});}
 async link(){await this.run(async m=>{await this.service.linkBook(m,this.selectedBook,this.bookReason||'Retail price book linked by an administrator');this.selectedBook='';return 'Price book linked.';});}
 async createBook(){
  await this.run(async m=>{
   const rows=this.prices.filter(p=>p.skuId||p.amount.trim());
   if(rows.some(p=>!p.skuId))throw new Error('Choose a SKU for every price row.');
   await this.service.createAndLinkBook(m,rows,this.bookReason);
   this.prices=[{skuId:'',amount:''}];
   return 'Retail price book created, activated and linked.';
  });
 }

 private async run(action:(market:StaffMarket)=>Promise<string>){
  const m=this.market();if(!m||this.busy())return;
  this.busy.set(true);this.error.set('');this.notice.set('');
  try{const done=await action(m);await this.reload();this.notice.set(done);}
  catch(e){this.error.set(this.message(e));}
  finally{this.busy.set(false);}
 }

 private message(e:any):string{
  const code=e?.error?.code;
  const reasons=Array.isArray(e?.error?.violations)?e.error.violations.map((v:any)=>v?.message).filter((m:any)=>typeof m==='string'&&m).join(' '):'';
  if(code==='MARKET_RULE_VIOLATION')return 'Commerce refused this change. '+(reasons||'To enable, the market needs a valid tax policy, a returns policy revision, an active NGN retail book that is currently effective, and NG delivery with valid address rules.');
  if(code==='VERSION_MISMATCH'||e?.status===412)return 'The market changed since it was loaded. It has been reloaded; review and save again.';
  if(e?.status===403)return 'Your account is not allowed to make this change (Admin role required).';
  return e?.error?.detail||e?.message||'The request failed.';
 }
}
