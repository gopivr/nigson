import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnDestroy, Output, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { loadGoogleMaps } from './google-maps.loader';
import { PinnedPoint, PlaceAddress, placeAddress, round6 } from './address-fields';
export type { PinnedPoint, PlaceAddress } from './address-fields';
export { placeAddress } from './address-fields';

/**
 * Google Places address autocomplete (Nigeria only). Choosing a suggestion
 * fills the address fields and supplies the place's coordinates, which are
 * sent to PandaGo instead of relying on typed-address geocoding. Without a
 * configured browser key nothing renders and the form keeps typed addresses.
 */
@Component({
  selector: 'nigson-address-autocomplete',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div *ngIf="state() !== 'unavailable'" class="w-full min-w-0 max-w-full space-y-2">
      <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink">
        Find your address <span *ngIf="required" class="text-brand">*</span>
      </label>
      <div #search class="nigson-place-search w-full min-w-0 max-w-full rounded-md"></div>
      <p *ngIf="state() === 'loading'" class="text-xs text-muted-ink">Loading address search…</p>
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <p [class]="located() ? 'text-emerald-700' : 'text-muted-ink'">
          {{ located() ? 'Delivery location set' + (chosen() ? ': ' + chosen() : '.') : 'Start typing your street, estate or landmark and pick it from the list.' }}
        </p>
        <button type="button" (click)="useCurrentLocation()" class="font-semibold text-brand hover:text-brand-deep">Use my current location</button>
      </div>
      <p *ngIf="locationError()" class="text-xs text-rose-600">{{ locationError() }}</p>
    </div>
  `
})
export class AddressAutocompleteComponent implements AfterViewInit, OnDestroy {
  /** Existing coordinates (editing a saved address) count as already located. */
  @Input() set latitude(value: number | null | undefined) { this.hasLatitude = value != null; this.syncLocated(); }
  @Input() set longitude(value: number | null | undefined) { this.hasLongitude = value != null; this.syncLocated(); }
  @Input() required = false;
  @Output() pinChange = new EventEmitter<PinnedPoint>();
  @Output() placeSelected = new EventEmitter<PlaceAddress>();
  /** True when the search loaded, false when no key is configured or loading failed. */
  @Output() availability = new EventEmitter<boolean>();

  @ViewChild('search') private searchEl?: ElementRef<HTMLDivElement>;

  readonly state = signal<'loading' | 'ready' | 'unavailable'>('loading');
  readonly located = signal(false);
  readonly chosen = signal<string | null>(null);
  readonly locationError = signal<string | null>(null);

  private readonly zone = inject(NgZone);
  private readonly doc = inject(DOCUMENT);
  private hasLatitude = false;
  private hasLongitude = false;
  private destroyed = false;

  async ngAfterViewInit() {
    const maps = await loadGoogleMaps(this.doc).catch(() => null);
    if (this.destroyed) return;
    try {
      const places = maps ? await maps.importLibrary('places') : null;
      if (!places?.PlaceAutocompleteElement || !this.searchEl || this.destroyed) { this.unavailable(); return; }
      const element = new places.PlaceAutocompleteElement({ includedRegionCodes: ['ng'] });
      element.setAttribute('placeholder', 'Search street, estate or landmark');
      element.className = 'checkout-address-search';
      element.style.width = '100%';
      element.style.height = '48px';
      element.style.border = '1px solid var(--hairline, #e5e7eb)';
      element.style.borderRadius = '0.375rem';
      element.style.background = 'var(--surface-alt, #f8f8f8)';
      element.style.color = 'var(--ink, #171717)';
      element.style.colorScheme = 'light';
      element.style.fontFamily = 'inherit';
      element.style.fontSize = '0.875rem';
      element.style.setProperty('--gmpx-color-surface', 'var(--surface-alt, #f8f8f8)');
      element.style.setProperty('--gmpx-color-on-surface', 'var(--ink, #171717)');
      element.style.setProperty('--gmpx-color-on-surface-variant', 'var(--muted-ink, #737373)');
      element.style.setProperty('--gmpx-color-primary', 'var(--brand, #d62828)');
      element.style.setProperty('--gmpx-font-family', 'inherit');
      element.style.setProperty('--gmpx-font-size', '0.875rem');
      this.searchEl.nativeElement.appendChild(element);
      // Newer API versions emit gmp-select with a prediction, older ones gmp-placeselect with a place.
      element.addEventListener('gmp-select', (event: any) => this.select(event.placePrediction?.toPlace?.()));
      element.addEventListener('gmp-placeselect', (event: any) => this.select(event.place));
      this.state.set('ready');
      this.availability.emit(true);
    } catch {
      this.unavailable();
    }
  }

  ngOnDestroy() { this.destroyed = true; }

  useCurrentLocation() {
    this.locationError.set(null);
    const geo = this.doc.defaultView?.navigator?.geolocation;
    if (!geo) { this.locationError.set('Location is not available in this browser. Search for your address instead.'); return; }
    geo.getCurrentPosition(
      position => this.zone.run(() => {
        this.chosen.set('your current location');
        this.emitPoint(position.coords.latitude, position.coords.longitude);
      }),
      () => this.zone.run(() => this.locationError.set('We could not read your location. Search for your address instead.')),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  private async select(place: any) {
    if (!place) return;
    try {
      await place.fetchFields({ fields: ['location', 'addressComponents', 'formattedAddress'] });
    } catch {
      this.zone.run(() => this.locationError.set('That address could not be loaded. Try another suggestion.'));
      return;
    }
    this.zone.run(() => {
      this.locationError.set(null);
      this.placeSelected.emit(placeAddress(place.addressComponents));
      this.chosen.set(place.formattedAddress ?? null);
      const location = place.location;
      if (location) this.emitPoint(location.lat(), location.lng());
    });
  }

  private emitPoint(lat: number, lng: number) {
    this.located.set(true);
    this.pinChange.emit({ latitude: round6(lat), longitude: round6(lng) });
  }

  private syncLocated() {
    this.located.set(this.hasLatitude && this.hasLongitude);
    if (!this.located()) this.chosen.set(null);
  }

  private unavailable() {
    this.state.set('unavailable');
    this.availability.emit(false);
  }
}
