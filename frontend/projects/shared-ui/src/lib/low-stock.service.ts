import {Injectable,inject} from '@angular/core';
import {HttpClient,HttpHeaders} from '@angular/common/http';
import {firstValueFrom} from 'rxjs';

/** Effective low-stock threshold (API-252); version is the inventory.low-stock setting version for API-135. */
export interface LowStockThreshold { threshold:string; configured:boolean; version:number; }

/** Default used when the threshold cannot be read; matches the Commerce deployment default. */
export const DEFAULT_LOW_STOCK_THRESHOLD='10';

@Injectable({providedIn:'root'})
export class LowStockService {
 private http=inject(HttpClient);
 load():Promise<LowStockThreshold>{return firstValueFrom(this.http.get<LowStockThreshold>('/api/v1/staff/inventory/low-stock-threshold'));}
 /** Saves the threshold as the active inventory.low-stock setting (ADMIN; audited, versioned). */
 async save(threshold:string,version:number,reason:string):Promise<void>{
  const value=threshold.trim(),why=reason.trim();
  if(!/^(0|[1-9][0-9]{0,16})(\.[0-9]{1,3})?$/.test(value))throw new Error('Enter a whole number of units, e.g. 100.');
  if(why.length<10||why.length>500)throw new Error('Give a reason of 10 to 500 characters.');
  const headers=new HttpHeaders({'Idempotency-Key':crypto.randomUUID(),'If-Match':'"'+version+'"'});
  await firstValueFrom(this.http.put('/api/v1/commerce/staff/configuration/inventory.low-stock',{value:{schemaVersion:1,threshold:value},active:true,reason:why},{headers}));
 }
}
