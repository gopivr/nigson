import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { loadGoogleMaps } from './google-maps.loader';

import { PinnedPoint, PlaceAddress, placeAddress, LAGOS, round6 } from './address-fields';
export type { PinnedPoint, PlaceAddress } from './address-fields';
export { placeAddress } from './address-fields';

/**
 * Search for a Nigerian place, then drag the map so the fixed centre pin sits
 * on the delivery door. Emits coordinates only after the customer chooses a
 * place, moves the map or uses their current location.
 */
@Component({
  selector: 'nigson-address-pin',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div *ngIf="state() !== 'unavailable'" class="space-y-2">
      <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink">Delivery location on the map <span *ngIf="required" class="text-brand">*</span></label>
      <div #search class="nigson-place-search"></div>
      <div class="relative overflow-hidden rounded-xl border border-hairline bg-surface-alt" style="height: 260px">
        <div #map class="absolute inset-0"></div>
        <div *ngIf="state() === 'loading'" class="absolute inset-0 grid place-items-center text-xs text-muted-ink">Loading map…</div>
        <svg *ngIf="state() === 'ready'" aria-hidden="true" viewBox="0 0 24 36" class="pointer-events-none absolute left-1/2 top-1/2 h-9 w-6 -translate-x-1/2 -translate-y-full drop-shadow">
          <path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 24 12 24s12-15 12-24C24 5.4 18.6 0 12 0z" fill="#c2410c"/>
          <circle cx="12" cy="12" r="4.5" fill="#fff"/>
        </svg>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <p [class]="pinned() ? 'text-emerald-700' : 'text-muted-ink'">
          {{ pinned() ? 'Pin set. Drag the map to adjust it to your exact door.' : 'Search for your street or area, then drag the map so the pin sits on your door.' }}
        </p>
        <button type="button" (click)="useCurrentLocation()" class="font-semibold text-brand hover:text-brand-deep">Use my current location</button>
      </div>
      <p *ngIf="locationError()" class="text-xs text-rose-600">{{ locationError() }}</p>
    </div>
  `
})
export class AddressPinComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() latitude: number | null | undefined = null;
  @Input() longitude: number | null | undefined = null;
  @Input() required = false;
  @Output() pinChange = new EventEmitter<PinnedPoint>();
  @Output() placeSelected = new EventEmitter<PlaceAddress>();
  /** True when the map loaded, false when no key is configured or loading failed. */
  @Output() availability = new EventEmitter<boolean>();

  @ViewChild('map') private mapEl?: ElementRef<HTMLDivElement>;
  @ViewChild('search') private searchEl?: ElementRef<HTMLDivElement>;

  readonly state = signal<'loading' | 'ready' | 'unavailable'>('loading');
  readonly pinned = signal(false);
  readonly locationError = signal<string | null>(null);

  private readonly zone = inject(NgZone);
  private readonly doc = inject(DOCUMENT);
  private map: any = null;
  private listeners: any[] = [];
  private moved = false;
  private destroyed = false;

  async ngAfterViewInit() {
    const maps = await loadGoogleMaps(this.doc).catch(() => null);
    if (this.destroyed) return;
    if (!maps || !this.mapEl) { this.unavailable(); return; }
    try {
      const { Map } = await maps.importLibrary('maps');
      const hasPoint = this.latitude != null && this.longitude != null;
      const center = hasPoint ? { lat: Number(this.latitude), lng: Number(this.longitude) } : LAGOS;
      this.zone.runOutsideAngular(() => {
        this.map = new Map(this.mapEl!.nativeElement, {
          center, zoom: hasPoint ? 17 : 11, disableDefaultUI: true, zoomControl: true,
          gestureHandling: 'greedy', clickableIcons: false
        });
        this.listeners.push(this.map.addListener('dragstart', () => { this.moved = true; }));
        this.listeners.push(this.map.addListener('idle', () => { if (this.moved) this.zone.run(() => this.emitCentre()); }));
      });
      this.pinned.set(hasPoint);
      this.state.set('ready');
      this.availability.emit(true);
      await this.attachSearch(maps);
    } catch {
      this.unavailable();
    }
  }

  /** Follow a different saved point (for example editing another address) without re-emitting it. */
  ngOnChanges(changes: SimpleChanges) {
    if (!this.map || !(changes['latitude'] || changes['longitude'])) return;
    if (this.latitude == null || this.longitude == null) { this.pinned.set(false); this.moved = false; return; }
    const centre = this.map.getCenter?.();
    const lat = Number(this.latitude), lng = Number(this.longitude);
    if (!centre || Math.abs(centre.lat() - lat) > 1e-6 || Math.abs(centre.lng() - lng) > 1e-6) {
      this.map.setCenter({ lat, lng });
      this.map.setZoom(17);
    }
    this.pinned.set(true);
  }

  ngOnDestroy() {
    this.destroyed = true;
    for (const listener of this.listeners) listener?.remove?.();
    this.listeners = [];
  }

  useCurrentLocation() {
    this.locationError.set(null);
    const geo = this.doc.defaultView?.navigator?.geolocation;
    if (!geo || !this.map) { this.locationError.set('Location is not available in this browser. Search or drag the map instead.'); return; }
    geo.getCurrentPosition(
      position => this.zone.run(() => this.moveTo(position.coords.latitude, position.coords.longitude)),
      () => this.zone.run(() => this.locationError.set('We could not read your location. Search or drag the map instead.')),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  private async attachSearch(maps: any) {
    if (!this.searchEl) return;
    const places = await maps.importLibrary('places');
    if (!places?.PlaceAutocompleteElement) return;
    const element = new places.PlaceAutocompleteElement({ includedRegionCodes: ['ng'] });
    element.setAttribute('placeholder', 'Search street, estate or landmark');
    element.style.width = '100%';
    this.searchEl.nativeElement.appendChild(element);
    const select = async (place: any) => {
      if (!place) return;
      await place.fetchFields({ fields: ['location', 'addressComponents'] });
      this.zone.run(() => {
        this.placeSelected.emit(placeAddress(place.addressComponents));
        const location = place.location;
        if (location) this.moveTo(location.lat(), location.lng());
      });
    };
    // Newer API versions emit gmp-select with a prediction, older ones gmp-placeselect with a place.
    element.addEventListener('gmp-select', (event: any) => select(event.placePrediction?.toPlace?.()));
    element.addEventListener('gmp-placeselect', (event: any) => select(event.place));
  }

  private moveTo(lat: number, lng: number) {
    if (!this.map) return;
    this.map.setCenter({ lat, lng });
    this.map.setZoom(18);
    this.moved = true;
    this.emitCentre();
  }

  private emitCentre() {
    const centre = this.map?.getCenter?.();
    if (!centre) return;
    this.pinned.set(true);
    this.pinChange.emit({ latitude: round6(centre.lat()), longitude: round6(centre.lng()) });
  }

  private unavailable() {
    this.state.set('unavailable');
    this.availability.emit(false);
  }
}
