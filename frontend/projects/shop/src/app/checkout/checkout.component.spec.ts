import '@angular/compiler';
import { computed, signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { describe, it, expect, vi } from 'vitest';
import { CheckoutComponent } from './checkout.component';

function setup() {
  const component: any = Object.create(CheckoutComponent.prototype);
  Object.assign(component, {
    step: () => 1, address: { street: '12 Test street', instructions: '', city: 'Lagos', state: 'Lagos', postal: '' },
    selectedAddressId: '', savedAddresses: [], createdAddress: null, saveNewAddress: false, phoneEdited: false,
    deliveryQuote: signal(null), deliveryQuoteAddressId: null,
    customer: { fullName: 'Test Customer', phone: '+2348000000001' },
    card: { name: 'Test User', number: '1234 5678 1234 5678', expiry: '12/30', cvv: '123' },
    netbank: { bank: 'Access Bank', userId: 'user1', pin: '1234' },
    deliveryMode: () => 'IMMEDIATE', scheduledForLocal: () => '',
    payment: () => 'credit',
    modalError: { set: vi.fn() }, processing: { set: vi.fn() }, errorMsg: signal<string | null>(null),
    cart: { selectedItems: () => [{ lineId: 'line-1', skuId: 'sku', quantity: 2, unitPriceMinorUnits: 700 }], loadCart:()=>of(null) },
    session: { fullName: () => '' }, http: { post: vi.fn(), patch: vi.fn() }, router: { navigate: vi.fn() },
    mapAvailable: signal(false), account: { checkAddressCoverage: vi.fn(() => of(null)), addressCoverage: () => ({}) }
  });
  component.checkoutItems = computed(() => component.cart.selectedItems());
  return component;
}

describe('Checkout automatic delivery location', () => {
  it('saves only floor, door and delivery instructions in address line2', async () => {
    const c = setup(); c.address.instructions = '  2nd Floor, Door B – leave at the door  ';
    c.http.post.mockReturnValue(of({ id: 'address' }));
    await c.ensureAddressId();
    expect(c.http.post.mock.calls[0][1]).toMatchObject({
      line1: '12 Test street', line2: '2nd Floor, Door B – leave at the door',
      recipient: 'Test Customer', phone: '+2348000000001'
    });
  });
  it('keeps absent delivery instructions null', async () => {
    const c = setup(); c.address.instructions = '  ';
    c.http.post.mockReturnValue(of({ id: 'address' }));
    await c.ensureAddressId();
    expect(c.http.post.mock.calls[0][1].line2).toBeNull();
  });
  it('shows saved floor/door details and clears them when choosing a new address', () => {
    const c = setup(); c.deliveryQuote = signal(null);
    c.savedAddresses = [{ id: 'saved', line1: '12 Test street', line2: 'Floor 2, Door B', countryCode: 'NG' }];
    c.selectAddress('saved'); expect(c.address.instructions).toBe('Floor 2, Door B');
    c.selectAddress(''); expect(c.address.instructions).toBe('');
  });
  it('invalidates the address and delivery quote when instructions change', () => {
    const c = setup(); c.createdAddress = { id: 'old', version: 1 }; c.deliveryQuote = signal({ id: 'quote' }); c.deliveryQuoteAddressId = 'old';
    c.address.instructions = 'Door B'; c.addressChanged();
    expect(c.createdAddress).toBeNull(); expect(c.deliveryQuote()).toBeNull(); expect(c.deliveryQuoteAddressId).toBeNull();
  });
  it('checks the existing address line2 limit before continuing', () => {
    const c = setup(); c.address.instructions = 'A'.repeat(201);
    expect(c.validate()).toContain('200 characters');
  });

  it('accepts a complete postal address without asking for coordinates', () => {
    const c = setup();
    expect(c.validate()).toBeNull();
    c.address.street = '';
    expect(c.validate()).toContain('Street address');
  });
  it('saves the postal address without client-supplied coordinates', async () => {
    const c = setup(); c.http.post.mockReturnValue(of({ id: 'saved-address' }));
    expect(await c.ensureAddressId()).toBe('saved-address');
    const body = c.http.post.mock.calls[0][1];
    expect(body).toMatchObject({ line1: '12 Test street', city: 'Lagos' });
    expect(body).not.toHaveProperty('latitude');
    expect(body).not.toHaveProperty('longitude');
  });
  it('uses saved addresses without requiring or patching coordinates', async () => {
    const c = setup(); c.selectedAddressId = 'saved-address';
    c.savedAddresses = [{ id: 'saved-address', phone: c.customer.phone, version: 2 }];
    expect(await c.ensureAddressId()).toBe('saved-address');
    expect(c.http.patch).not.toHaveBeenCalled();
  });
  it('does not silently overwrite a saved address phone during checkout', async () => {
    const c = setup(); c.selectedAddressId = 'saved-address';
    const saved = { id: 'saved-address', phone: '+2348098765432', version: 2 };
    c.savedAddresses = [{ ...saved }];
    c.customer.phone = '08012345678';
    expect(await c.ensureAddressId()).toBe('saved-address');
    expect(c.http.patch).not.toHaveBeenCalled();
    expect(c.http.post).not.toHaveBeenCalled();
    expect(c.savedAddresses[0]).toEqual(saved);
  });
  it('rejects an invalid delivery phone before any address or quote call', async () => {
    const c = setup(); c.customer.phone = '12345678901';
    await expect(c.ensureAddressId()).rejects.toThrow('country code');
    expect(c.http.post).not.toHaveBeenCalled();
    expect(c.http.patch).not.toHaveBeenCalled();
  });
  it('shows the exact backend address lookup failure', () => {
    const c = setup();
    expect(c.errorMessage({ status: 422, error: { code: 'ADDRESS_NOT_LOCATED', detail: 'Enter a complete street address.' } })).toBe('Enter a complete street address.');
  });
  it('identifies disabled delivery instead of advising an ineffective retry', () => {
    expect(setup().errorMessage({ url: '/api/v1/carts/id/delivery-quotes', status: 422, error: { code: 'FEATURE_DISABLED' } })).toContain('disabled on the server');
  });
  it('stays on the address step when the server cannot provide a delivery quote', async () => {
    const c = setup();
    c.session = { authenticated: () => true, canShop: () => true, guest: () => false };
    c.validate = () => null;
    c.errorMsg = signal(null);
    c.next = vi.fn();
    c.requestDeliveryQuote = vi.fn().mockRejectedValue({
      url: '/api/v1/carts/cart/delivery-quotes',
      status: 422,
      error: { code: 'FEATURE_DISABLED' }
    });

    await c.advance();

    expect(c.next).not.toHaveBeenCalled();
    expect(c.errorMsg()).toContain('disabled on the server');
  });
  it('requires a scheduled time and enforces the PandaGo 45-minute to 7-day window', () => {
    const c = setup();
    c.deliveryMode = () => 'SCHEDULED';
    c.scheduledForLocal = () => '';
    expect(c.validate()).toContain('Choose a delivery date');
    c.scheduledForLocal = () => c.localDateTime(new Date(Date.now() + 10 * 60 * 1000));
    expect(c.validate()).toContain('between 45 minutes and 7 days');
    c.scheduledForLocal = () => c.localDateTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
    expect(c.validate()).toBeNull();
  });
  it('sends the selected delivery timing with the quote request', async () => {
    const c = setup();
    c.deliveryMode = () => 'SCHEDULED';
    c.scheduledForLocal = () => c.localDateTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
    c.cart = { ...c.cart, cartId: () => 'cart', cartVersion: () => 3 };
    c.ensureAddressId = vi.fn().mockResolvedValue('address');
    c.quoteLoading = { set: vi.fn() };
    c.deliveryQuote = { set: vi.fn() };
    c.http.post.mockReturnValue(of({ id: 'quote-1' }));
    expect(await c.requestDeliveryQuote()).toEqual({ id: 'quote-1' });
    const [url, body] = c.http.post.mock.calls[0];
    expect(url).toBe('/api/v1/carts/cart/delivery-quotes');
    expect(body.lineIds).toEqual(['line-1']);
    expect(body.deliveryMode).toBe('SCHEDULED');
    expect(body.scheduledFor).toMatch(/Z$/);
  });
  it('skips card validation for cash on delivery', async () => {
    const c = setup();
    c.payment = () => 'cod';
    c.session = { authenticated: () => false, canShop: () => false, guest: () => false, ensureShopper: vi.fn(() => of(false)), signIn: vi.fn() };
    c.validatePayment = vi.fn();
    await c.payNow();
    expect(c.validatePayment).not.toHaveBeenCalled();
    // No sign-in wall: a visitor without a session gets a guest session instead.
    expect(c.session.ensureShopper).toHaveBeenCalledOnce();
    expect(c.session.signIn).not.toHaveBeenCalled();
    expect(c.http.post).not.toHaveBeenCalled();
  });
  it('saves the guest receipt contact before leaving the customer step', async () => {
    const c = setup();
    c.session = { authenticated: () => false, canShop: () => true, guest: () => true };
    c.step = () => 0; c.next = vi.fn(); c.errorMsg = { set: vi.fn() };
    c.customer = { fullName: ' Ada Obi ', email: 'ada@example.com', phone: '08012345678' };
    c.http.put = vi.fn(() => of({ id: 'party', version: 1 }));
    await c.advance();
    expect(c.http.put).toHaveBeenCalledOnce();
    expect(c.http.put.mock.calls[0][0]).toBe('/api/v1/me/guest-contact');
    expect(c.http.put.mock.calls[0][1]).toEqual({ displayName: 'Ada Obi', email: 'ada@example.com' });
    expect(c.http.put.mock.calls[0][2].headers.get('Idempotency-Key')).toBeTruthy();
    expect(c.next).toHaveBeenCalled();
    await c.advance();
    expect(c.http.put).toHaveBeenCalledOnce();
  });
  it('keeps a guest on the customer step when the contact cannot be saved', async () => {
    const c = setup();
    c.session = { authenticated: () => false, canShop: () => true, guest: () => true };
    c.step = () => 0; c.next = vi.fn(); c.errorMsg = { set: vi.fn() };
    c.customer = { fullName: 'Ada Obi', email: 'ada@example.com', phone: '08012345678' };
    c.http.put = vi.fn(() => throwError(() => ({ status: 422, error: { title: 'Party rule violation' } })));
    await c.advance();
    expect(c.next).not.toHaveBeenCalled();
    expect(c.errorMsg.set).toHaveBeenLastCalledWith('Party rule violation');
  });
  it('does not use an expired delivery quote when refreshing it fails', async () => {
    const c = setup();
    c.payment = () => 'cod';
    c.session = { authenticated: () => true, canShop: () => true, guest: () => false };
    c.cart = { cartId: () => 'cart' };
    c.ensureAddressId = vi.fn().mockResolvedValue('address');
    c.deliveryQuote = () => ({
      id: 'expired-client-quote',
      expiresAt: new Date(Date.now() - 1000).toISOString()
    });
    c.deliveryQuoteAddressId = 'address';
    c.requestDeliveryQuote = vi.fn().mockRejectedValue({
      url: '/api/v1/carts/cart/delivery-quotes',
      status: 422,
      error: { code: 'FEATURE_DISABLED' }
    });

    await c.payNow();

    expect(c.http.post).not.toHaveBeenCalled();
    expect(c.modalError.set).toHaveBeenLastCalledWith(expect.stringContaining('disabled on the server'));
  });
  it('stops before order creation when the quote changes a displayed price', async () => {
    const c = setup();c.payment=()=> 'cod';c.session={authenticated:()=>true,canShop:()=>true,guest:()=>false};
    c.cart={cartId:()=> 'cart',selectedItems:()=>[{lineId:'line-1',skuId:'sku',quantity:2,unitPriceMinorUnits:1200}],pricingError:()=>null,reviewRequired:()=>false,loadCart:vi.fn(()=>of(null))};
    c.ensureAddressId=vi.fn().mockResolvedValue('address');
    const carrier={id:'carrier',expiresAt:new Date(Date.now()+60000).toISOString()};c.deliveryQuote=Object.assign(()=>carrier,{set:vi.fn()});c.deliveryQuoteAddressId='address';
    c.http.post.mockReturnValueOnce(of({id:'quote',quoteHash:'hash',lines:[{skuId:'sku',quantity:'2',unitAmount:'7.00'}]}));
    await c.payNow();expect(c.http.post).toHaveBeenCalledOnce();expect(c.cart.loadCart).toHaveBeenCalledOnce();expect(c.modalError.set).toHaveBeenLastCalledWith('Prices or quantities changed. Review your cart before placing the order.');
  });
  it('places a COD order without a hosted payment and navigates using its server order ID', async () => {
    const c = setup();
    c.payment = () => 'cod';
    c.session = { authenticated: () => true, canShop: () => true, guest: () => false };
    c.cart = { cartId: () => 'cart', selectedItems:()=>[{lineId:'line-1',skuId:'sku',quantity:2,unitPriceMinorUnits:700}], pricingError:()=>null,reviewRequired:()=>false,loadCart:()=>of(null) };
    c.ensureAddressId = vi.fn().mockResolvedValue('address');
    c.deliveryQuote = () => ({ id: 'carrier', expiresAt: new Date(Date.now() + 60000).toISOString() });
    c.deliveryQuoteAddressId = 'address';
    c.payOpen = { set: vi.fn() };
    c.http.post.mockReturnValueOnce(of({ id: 'quote', quoteHash: 'hash',lines:[{skuId:'sku',quantity:'2',unitAmount:'7.00'}] }))
      .mockReturnValueOnce(of({ order: { id: 'order' }, payment: null }));
    await c.payNow();
    expect(c.http.post).toHaveBeenCalledTimes(2);
    expect(c.http.post.mock.calls[0][1].lineIds).toEqual(['line-1']);
    expect(c.http.post.mock.calls[1][1]).toEqual({ checkoutQuoteId: 'quote', quoteHash: 'hash', paymentMethod: 'CASH_ON_DELIVERY' });
    expect(c.router.navigate).toHaveBeenCalledWith(['/checkout/success'], { queryParams: { id: 'order', method: 'cod' } });
  });

  describe('Card validation and input formatting', () => {
    it('validates cardholder name requiring letters only', () => {
      const c = setup();
      c.card.name = '';
      expect(c.validatePayment()).toContain('cardholder name');
      c.card.name = '12345';
      expect(c.validatePayment()).toContain('letters only');
      c.card.name = 'John Doe';
      expect(c.validatePayment()).toBeNull();
    });

    it('validates card number requiring 13 to 19 digits', () => {
      const c = setup();
      c.card.number = '1234';
      expect(c.validatePayment()).toContain('13 to 19 digits');
      c.card.number = '4111 1111 1111 1111';
      expect(c.validatePayment()).toBeNull();
    });

    it('validates expiry format and non-expired date', () => {
      const c = setup();
      c.card.expiry = '13/30';
      expect(c.validatePayment()).toContain('MM/YY format');
      c.card.expiry = 'invalid';
      expect(c.validatePayment()).toContain('MM/YY format');
      c.card.expiry = '01/20'; // past year
      expect(c.validatePayment()).toContain('expired');
      c.card.expiry = '12/35'; // future
      expect(c.validatePayment()).toBeNull();
    });

    it('validates CVV requiring 3 or 4 digits', () => {
      const c = setup();
      c.card.cvv = '12';
      expect(c.validatePayment()).toContain('3 or 4 digit');
      c.card.cvv = 'abc';
      expect(c.validatePayment()).toContain('3 or 4 digit');
      c.card.cvv = '123';
      expect(c.validatePayment()).toBeNull();
      c.card.cvv = '1234';
      expect(c.validatePayment()).toBeNull();
    });

    it('sanitizes inputs via onCardNameInput, onCardNumberInput, onExpiryInput, onCvvInput', () => {
      const c = setup();
      const fakeEvent = (val: string) => ({ target: { value: val } } as any);

      c.onCardNameInput(fakeEvent('John123! Doe'));
      expect(c.card.name).toBe('John Doe');

      c.onCardNumberInput(fakeEvent('4111abcd222233334444'));
      expect(c.card.number).toBe('4111 2222 3333 4444');

      c.onExpiryInput(fakeEvent('12a30'));
      expect(c.card.expiry).toBe('12/30');

      c.onCvvInput(fakeEvent('12ab3'));
      expect(c.card.cvv).toBe('123');
    });
  });

});

function prefillCheckout(){
 const c=setup();c.customer.phone='';c.session={authenticated:()=>true,canShop:()=>true,guest:()=>false,fullName:()=>'',email:()=>''};c.shop={user:()=>null};c.deliveryQuote=signal(null);const profile=new Subject<any>(),addresses=new Subject<any>();c.account={loadProfile:()=>profile,loadAddresses:()=>addresses,checkAddressCoverage:vi.fn(()=>of(null)),addressCoverage:()=>({})};return {c,profile,addresses};
}
describe('Checkout phone prefilling',()=>{
 it('loads the saved profile phone when no address is selected',()=>{const {c,profile,addresses}=prefillCheckout();c.ngOnInit();addresses.next([]);profile.next({displayName:'Customer',email:'test@example.invalid',phone:'+2348012345678'});expect(c.customer.phone).toBe('+2348012345678');});
 it('uses the delivery address phone regardless of profile response order',()=>{
  for(const profileFirst of [true,false]){const {c,profile,addresses}=prefillCheckout();c.ngOnInit();const p={phone:'+2348012345678'};if(profileFirst)profile.next(p);addresses.next([{id:'address',isDefault:true,phone:'+2348098765432'}]);if(!profileFirst)profile.next(p);expect(c.customer.phone).toBe('+2348098765432');}
 });
 it('preserves a deliberate phone edit when asynchronous saved data arrives',()=>{const {c,profile,addresses}=prefillCheckout();c.ngOnInit();c.phoneChanged('+2348099999999');profile.next({phone:'+2348012345678'});addresses.next([{id:'address',phone:'+2348098765432'}]);expect(c.customer.phone).toBe('+2348099999999');});
 it('normalizes local and full international inputs before delivery requests',()=>{const c=setup();for(const [input,expected] of [['8012345678','+2348012345678'],['+2348012345678','+2348012345678'],['+447700900123','+447700900123']]){c.customer.phone=input;expect(c.deliveryPhone()).toBe(expected);}});

  it('sends coordinates from a picked suggestion with a new checkout address', async () => {
    const c = setup(); c.pinMoved({ latitude: 6.43547, longitude: 3.48104 });
    c.http.post.mockReturnValue(of({ id: 'address' }));
    await c.ensureAddressId();
    expect(c.http.post.mock.calls[0][1]).toMatchObject({ latitude: 6.43547, longitude: 3.48104 });
  });
  it('requires a picked suggestion for a new address only when address search is available', () => {
    const c = setup(); c.mapAvailable.set(true);
    expect(c.validate()).toContain('Find your address');
    c.pinMoved({ latitude: 6.5, longitude: 3.4 }); expect(c.validate()).toBeNull();
    const saved = setup(); saved.mapAvailable.set(true); saved.selectedAddressId = 'saved';
    expect(saved.validate()).toBeNull();
  });
  it('fills street, city and state from a chosen place and invalidates the quote', () => {
    const c = setup(); c.createdAddress = { id: 'old', version: 1 };
    c.placeChosen({ line1: '12 Admiralty Way', city: 'Lekki', region: 'Lagos', postalCode: '106104' });
    expect(c.address).toMatchObject({ street: '12 Admiralty Way', city: 'Lekki', state: 'Lagos', postal: '106104' });
    expect(c.createdAddress).toBeNull();
  });
  it('checks coverage for a selected saved address and shows it for that version only', () => {
    const c = setup(); c.savedAddresses = [{ id: 'saved', line1: 'x', countryCode: 'NG', version: 3, latitude: 6.5, longitude: 3.4 }];
    c.selectAddress('saved');
    expect(c.account.checkAddressCoverage).toHaveBeenCalledWith('saved');
    expect(c.address.latitude).toBe(6.5);
    c.account.addressCoverage = () => ({ saved: { addressId: 'saved', addressVersion: 3, status: 'NOT_SERVICEABLE', checkedAt: 'now' } });
    expect(c.selectedCoverage()).toBe('NOT_SERVICEABLE');
    expect(c.coverageText('NOT_SERVICEABLE')).toContain('outside our delivery area');
    c.account.addressCoverage = () => ({ saved: { addressId: 'saved', addressVersion: 2, status: 'DELIVERABLE', checkedAt: 'now' } });
    expect(c.selectedCoverage()).toBeNull();
  });
});
