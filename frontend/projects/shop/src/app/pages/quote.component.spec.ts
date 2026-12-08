import '@angular/compiler';
import {describe,it,expect} from 'vitest';
import {QuoteComponent} from './quote.component';

function card(){
 const c:any=Object.create(QuoteComponent.prototype);
 c.requestForm=()=>({t:(key:string)=>'text:'+key});
 return c as QuoteComponent;
}
describe('Quote request submission errors',()=>{
 it('explains each API problem code instead of showing the raw HTTP status',()=>{
  const c=card();
  expect(c.submitFailure({status:422,error:{code:'FEATURE_DISABLED'}})).toContain('not available right now');
  expect(c.submitFailure({status:401,error:{code:'AUTH_REQUIRED'}})).toContain('sign in');
  expect(c.submitFailure({status:429,error:{code:'RATE_LIMITED'}})).toContain('Wait a minute');
  expect(c.submitFailure({status:422,error:{code:'QUOTE_RULE_VIOLATION'}})).toContain('variant or quantity');
  expect(c.submitFailure({status:503,error:{code:'PROVIDER_UNAVAILABLE'}})).toContain('try again shortly');
 });
 it('keeps the sign-in requirement message and falls back to the page copy',()=>{
  const c=card();
  expect(c.submitFailure(new Error('Please sign in as a customer before requesting a quote.'))).toBe('Please sign in as a customer before requesting a quote.');
  expect(c.submitFailure({status:500,error:{code:'INTERNAL_ERROR'}})).toBe('text:submitError');
 });
});
