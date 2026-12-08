import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccountService, AddressDTO, AddressInput, AddressAutocompleteComponent, PinnedPoint, PlaceAddress, coverageLabel, PhoneInputComponent, normalizePhoneNumber } from 'shared-ui';
import { 
  LucideMapPin, LucidePlus, LucidePencil, LucideTrash2, LucideCheck, 
  LucideX, LucideLoader2, LucideStar
} from '@lucide/angular';

@Component({
  selector: 'app-addresses',
  standalone: true,
  imports: [
    CommonModule, FormsModule, AddressAutocompleteComponent, PhoneInputComponent,
    LucideMapPin, LucidePlus, LucidePencil, LucideTrash2, LucideCheck,
    LucideX, LucideLoader2, LucideStar
  ],
  template: `
    <div class="w-full min-w-0 space-y-6">
      <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6 md:p-8">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-widest text-brand">Delivery</p>
            <h2 class="text-xl font-extrabold text-ink sm:text-2xl">Saved Addresses</h2>
          </div>
          <button
            *ngIf="!showForm()"
            (click)="openAddForm()"
            class="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-deep"
          >
            <svg lucidePlus class="h-4 w-4 shrink-0"></svg> Add New Address
          </button>
        </div>
      </div>

      <!-- Add/Edit Address Form -->
      <div *ngIf="showForm()" class="min-w-0 rounded-2xl border border-hairline bg-white p-4 shadow-sm sm:p-6 md:p-8">
        <div class="mb-6 flex items-center justify-between border-b border-hairline pb-4">
          <h3 class="text-base font-bold text-ink">
            {{ editingId() ? 'Edit Address' : 'New Address' }}
          </h3>
          <button (click)="cancelForm()" class="text-muted-ink hover:text-ink">
            <svg lucideX class="h-5 w-5"></svg>
          </button>
        </div>

        <div *ngIf="formError()" class="mb-4 break-words rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {{ formError() }}
        </div>

        <form (submit)="saveAddress($event)" class="space-y-4">
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div class="min-w-0">
              <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
                Recipient Name <span class="text-brand">*</span>
              </label>
              <input
                required
                [(ngModel)]="formData.recipient"
                name="recipient"
                placeholder="Full Name"
                class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
              />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
                Phone Number <span class="text-brand">*</span>
              </label>
              <ui-phone-input [(ngModel)]="formData.phone" name="phone"></ui-phone-input>
            </div>
          </div>

          <div class="min-w-0">
            <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
              Address Label (optional)
            </label>
            <input
              [(ngModel)]="formData.label"
              name="label"
              placeholder="e.g. Lagos Warehouse, Office, Home"
              class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
            />
          </div>

          <nigson-address-autocomplete
            [latitude]="formData.latitude"
            [longitude]="formData.longitude"
            [required]="mapAvailable()"
            (pinChange)="pinMoved($event)"
            (placeSelected)="placeChosen($event)"
            (availability)="mapAvailable.set($event)">
          </nigson-address-autocomplete>

          <div class="min-w-0">
            <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
              Street Address <span class="text-brand">*</span>
            </label>
            <input
              required
              [(ngModel)]="formData.line1"
              name="line1"
              placeholder="Plot 123, Industrial Avenue"
              class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
            />
          </div>

          <div class="min-w-0">
            <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
              Floor, door and delivery instructions (optional)
            </label>
            <input
              [(ngModel)]="formData.line2"
              name="line2"
              maxlength="200"
              placeholder="2nd Floor, Door B – leave at the door"
              class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
            />
            <p class="mt-1 text-xs text-muted-ink">Only floor, door and extra delivery instructions. The rider will see these notes.</p>
          </div>

          <div class="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div class="min-w-0">
              <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
                City <span class="text-brand">*</span>
              </label>
              <input
                required
                [(ngModel)]="formData.city"
                name="city"
                placeholder="Ikeja"
                class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
              />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
                State / Region
              </label>
              <input
                [(ngModel)]="formData.region"
                name="region"
                placeholder="Lagos"
                class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
              />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-semibold uppercase tracking-wider text-muted-ink mb-1">
                Postal Code
              </label>
              <input
                [(ngModel)]="formData.postalCode"
                name="postalCode"
                placeholder="100001"
                class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
              />
            </div>
          </div>


          <details *ngIf="!mapAvailable()" class="rounded-xl border border-hairline p-4 text-sm" [open]="formData.latitude != null">
            <summary class="cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted-ink">Delivery coordinates (optional)</summary>
            <div class="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
              <input type="number" step="any" min="-90" max="90" [(ngModel)]="formData.latitude" name="latitude" placeholder="Latitude, e.g. 6.5244" aria-label="Delivery latitude"
                class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none" />
              <input type="number" step="any" min="-180" max="180" [(ngModel)]="formData.longitude" name="longitude" placeholder="Longitude, e.g. 3.3792" aria-label="Delivery longitude"
                class="w-full min-w-0 rounded-xl border border-hairline bg-white px-4 py-2.5 text-sm focus:border-brand focus:outline-none" />
            </div>
            <p class="mt-2 text-xs text-muted-ink">Without coordinates we look the address up from the street, city and state.</p>
          </details>

          <div class="flex items-center gap-2 pt-2">
            <input
              type="checkbox"
              id="isDefault"
              [(ngModel)]="formData.isDefault"
              name="isDefault"
              class="h-4 w-4 shrink-0 rounded border-gray-300 text-brand focus:ring-brand"
            />
            <label for="isDefault" class="cursor-pointer text-sm text-ink">
              Set as primary delivery address
            </label>
          </div>

          <div class="flex flex-wrap justify-end gap-3 border-t border-hairline pt-4">
            <button
              type="button"
              (click)="cancelForm()"
              class="min-h-[40px] rounded-full border border-hairline px-5 py-2.5 text-xs font-semibold transition-colors hover:border-brand hover:text-brand"
            >
              Cancel
            </button>
            <button
              type="submit"
              [disabled]="saving()"
              class="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-brand px-6 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-brand-deep disabled:opacity-50"
            >
              <svg *ngIf="!saving()" lucideCheck class="h-3.5 w-3.5"></svg>
              <svg *ngIf="saving()" lucideLoader2 class="h-3.5 w-3.5 animate-spin"></svg>
              {{ saving() ? 'Saving...' : 'Save Address' }}
            </button>
          </div>
        </form>
      </div>

      <!-- Loading State -->
      <div *ngIf="accountSvc.loadingAddresses()" class="rounded-2xl border border-hairline bg-white p-8 text-center sm:p-16">
        <svg lucideLoader2 class="mx-auto h-8 w-8 animate-spin text-brand"></svg>
        <p class="mt-4 text-sm text-muted-ink">Loading addresses...</p>
      </div>

      <!-- Empty State -->
      <div *ngIf="!accountSvc.loadingAddresses() && accountSvc.addresses().length === 0 && !showForm()" class="rounded-2xl border border-hairline bg-white p-8 text-center sm:p-16">
        <div class="mx-auto grid h-16 w-16 place-items-center rounded-full bg-surface-alt">
          <svg lucideMapPin class="h-8 w-8 text-muted-ink"></svg>
        </div>
        <p class="mt-4 text-lg font-bold text-ink">No saved addresses</p>
        <p class="mt-2 text-sm text-muted-ink">Add your warehouse, office, or delivery locations for faster order fulfillment.</p>
        <button (click)="openAddForm()" class="mt-6 inline-flex items-center gap-2 rounded-full bg-brand px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-deep">
          <svg lucidePlus class="h-4 w-4"></svg> Add Address
        </button>
      </div>

      <!-- Address Cards Grid -->
      <div *ngIf="!accountSvc.loadingAddresses() && accountSvc.addresses().length > 0" class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div *ngFor="let addr of accountSvc.addresses()" class="relative flex min-w-0 flex-col justify-between rounded-2xl border border-hairline bg-white p-4 shadow-sm sm:p-6">
          <div class="min-w-0">
            <div class="flex items-center justify-between gap-2">
              <span class="min-w-0 flex-1 truncate text-sm font-bold text-ink">
                {{ addr.label || addr.recipient }}
              </span>
              <span *ngIf="addr.isDefault" class="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand/10 px-2.5 py-0.5 text-[10px] font-bold text-brand">
                <svg lucideStar class="h-3 w-3 fill-brand"></svg> Primary
              </span>
            </div>

            <p class="mt-3 break-words text-sm font-semibold text-ink">{{ addr.recipient }}</p>
            <p class="mt-1 break-words text-xs leading-relaxed text-muted-ink">
              {{ addr.line1 }}<br/>
              <span *ngIf="addr.line2">{{ addr.line2 }}<br/></span>
              {{ addr.city }}<span *ngIf="addr.region">, {{ addr.region }}</span> <span *ngIf="addr.postalCode">{{ addr.postalCode }}</span><br/>
              Nigeria
            </p>
            <p class="mt-2 break-all text-xs text-muted-ink">
              Phone: <strong class="font-mono text-ink">{{ addr.phone }}</strong>
            </p>
            <p *ngIf="coverageFor(addr) as coverage"
               class="mt-3 inline-flex max-w-full flex-wrap items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
               [class]="coverage === 'DELIVERABLE' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'">
              <svg lucideMapPin class="h-3 w-3 shrink-0"></svg> {{ label(coverage) }}
            </p>
          </div>

          <div class="mt-6 flex items-center justify-between border-t border-hairline pt-4">
            <button
              (click)="editAddress(addr)"
              class="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-ink transition-colors hover:text-brand"
            >
              <svg lucidePencil class="h-3.5 w-3.5"></svg> Edit
            </button>
            <button
              (click)="deleteAddress(addr)"
              class="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-rose-600 transition-colors hover:text-rose-700"
            >
              <svg lucideTrash2 class="h-3.5 w-3.5"></svg> Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  `
})
export class AddressesComponent implements OnInit {
  accountSvc = inject(AccountService);

  showForm = signal(false);
  editingId = signal<string | null>(null);
  saving = signal(false);
  formError = signal<string | null>(null);
  /** Whether Google address search loaded; when it did, a picked suggestion is required. */
  mapAvailable = signal(false);
  readonly label = coverageLabel;

  formData: AddressInput = {
    recipient: '',
    phone: '',
    line1: '',
    line2: '',
    city: '',
    region: '',
    postalCode: '',
    countryCode: 'NG',
    latitude: null,
    longitude: null,
    isDefault: false
  };

  ngOnInit() {
    this.accountSvc.loadAddresses().subscribe(addresses => {
      for (const address of addresses ?? []) this.accountSvc.checkAddressCoverage(address.id).subscribe();
    });
  }

  /** Coverage badge for the current version of a saved address only. */
  coverageFor(addr: AddressDTO) {
    const result = this.accountSvc.addressCoverage()[addr.id];
    return result && result.addressVersion === addr.version ? result.status : null;
  }

  pinMoved(point: PinnedPoint) {
    this.formData.latitude = point.latitude;
    this.formData.longitude = point.longitude;
  }

  placeChosen(place: PlaceAddress) {
    if (place.line1) this.formData.line1 = place.line1;
    if (place.city) this.formData.city = place.city;
    if (place.region) this.formData.region = place.region;
    if (place.postalCode) this.formData.postalCode = place.postalCode;
  }

  openAddForm() {
    this.editingId.set(null);
    this.formData = {
      recipient: '',
      phone: '',
      line1: '',
      line2: '',
      city: '',
      region: '',
      postalCode: '',
      countryCode: 'NG',
      latitude: null,
      longitude: null,
      isDefault: this.accountSvc.addresses().length === 0
    };
    this.formError.set(null);
    this.mapAvailable.set(false);
    this.showForm.set(true);
  }

  editAddress(addr: AddressDTO) {
    this.editingId.set(addr.id);
    this.formData = {
      label: addr.label ?? '',
      recipient: addr.recipient,
      phone: addr.phone,
      line1: addr.line1,
      line2: addr.line2 ?? '',
      city: addr.city,
      region: addr.region ?? '',
      postalCode: addr.postalCode ?? '',
      countryCode: addr.countryCode || 'NG',
      latitude: addr.latitude ?? null,
      longitude: addr.longitude ?? null,
      isDefault: addr.isDefault
    };
    this.formError.set(null);
    this.showForm.set(true);
  }

  cancelForm() {
    this.showForm.set(false);
    this.editingId.set(null);
  }

  saveAddress(event: Event) {
    event.preventDefault();
    this.formError.set(null);

    const phone = normalizePhoneNumber(this.formData.phone);
    if (!this.formData.recipient || !phone || !this.formData.line1 || !this.formData.city) {
      this.formError.set('Please fill in all required fields.');
      return;
    }
    if (this.mapAvailable() && (this.formData.latitude == null || this.formData.longitude == null)) {
      this.formError.set('Find your address: start typing it in the search box and pick it from the suggestions, or use your current location.');
      return;
    }
    this.formData.phone = phone;
    const latitude = this.formData.latitude;
    const longitude = this.formData.longitude;
    if ((latitude == null) !== (longitude == null) ||
        latitude != null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) ||
        longitude != null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
      this.formError.set('Enter both valid delivery coordinates, or leave both blank.');
      return;
    }

    this.saving.set(true);
    const id = this.editingId();

    if (id) {
      const current = this.accountSvc.addresses().find(a => a.id === id);
      this.accountSvc.updateAddress(id, this.formData, current?.version).subscribe({
        next: (updated) => {
          this.saving.set(false);
          if (updated) {
            this.showForm.set(false);
            this.accountSvc.checkAddressCoverage(updated.id).subscribe();
          } else {
            this.formError.set('Failed to update address. Please check your details.');
          }
        },
        error: () => {
          this.saving.set(false);
          this.formError.set('An error occurred while saving the address.');
        }
      });
    } else {
      this.accountSvc.addAddress(this.formData).subscribe({
        next: (created) => {
          this.saving.set(false);
          if (created) {
            this.showForm.set(false);
            this.accountSvc.checkAddressCoverage(created.id).subscribe();
          } else {
            this.formError.set('Failed to create address. Please check your details.');
          }
        },
        error: () => {
          this.saving.set(false);
          this.formError.set('An error occurred while creating the address.');
        }
      });
    }
  }

  deleteAddress(addr: AddressDTO) {
    if (!confirm(`Delete address "${addr.label || addr.line1}"?`)) return;
    this.accountSvc.deleteAddress(addr.id, addr.version).subscribe();
  }
}
