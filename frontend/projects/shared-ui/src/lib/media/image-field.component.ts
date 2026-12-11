import { Component, ElementRef, EventEmitter, Input, Output, inject, signal, viewChild } from '@angular/core';
import { ImageUploadStage, MediaUploadService } from './media-upload.service';
import { acceptableImageUrl } from './image-prep';

/** Image picker for CMS fields: preview, upload to the media CDN, or paste a URL. */
@Component({
  selector: 'ui-image-field',
  standalone: true,
  template: `
    <div class="space-y-1.5">
      <div class="flex items-center gap-2">
        <div class="shrink-0 overflow-hidden rounded-md border border-gray-200 bg-gray-100" [class.h-14]="!compact" [class.w-20]="!compact" [class.h-10]="compact" [class.w-14]="compact">
          @if (value) {
            <img [src]="value" alt="" class="h-full w-full object-cover" (error)="broken.set(true)" (load)="broken.set(false)" />
          }
        </div>
        <div class="flex min-w-0 flex-1 flex-col gap-1.5">
          <div class="flex flex-wrap gap-1.5">
            <button type="button" (click)="picker()?.nativeElement?.click()" [disabled]="busy()"
              class="rounded-md border border-blue-600 bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60">
              {{ busy() ? stageLabel() : (value ? 'Replace image' : 'Upload image') }}
            </button>
            @if (value && !busy()) {
              <button type="button" (click)="set('')" class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">Remove</button>
            }
          </div>
          <input #file type="file" accept="image/jpeg,image/png,image/webp" class="hidden" (change)="upload($event)" />
          <input type="text" [value]="value" (change)="typed($any($event.target).value)" placeholder="https://… or /assets/…" [attr.aria-label]="label + ' URL'"
            class="w-full rounded-md border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-mono text-gray-700 focus:border-blue-500 focus:outline-none" />
        </div>
      </div>
      <p class="text-[10px] leading-tight text-gray-500">JPG, PNG or WebP. Keep below 2MB where possible.</p>
      @if (error()) { <p role="alert" class="text-[11px] text-red-600">{{ error() }}</p> }
      @else if (broken() && value) { <p class="text-[11px] text-amber-700">The image could not be loaded from this URL.</p> }
    </div>
  `,
})
export class ImageFieldComponent {
  private readonly media = inject(MediaUploadService);
  @Input() value = '';
  @Input() label = 'Image';
  @Input() compact = false;
  @Output() valueChange = new EventEmitter<string>();
  readonly picker = viewChild<ElementRef<HTMLInputElement>>('file');
  readonly busy = signal(false);
  readonly stage = signal<ImageUploadStage | null>(null);
  readonly error = signal<string | null>(null);
  readonly broken = signal(false);

  stageLabel(): string {
    return { preparing: 'Optimising…', uploading: 'Uploading…', scanning: 'Scanning…' }[this.stage() ?? 'uploading'];
  }

  set(value: string): void {
    this.value = value;
    this.broken.set(false);
    this.valueChange.emit(value);
  }

  typed(value: string): void {
    this.error.set(null);
    if (!acceptableImageUrl(value)) {
      this.error.set('Use an https:// address or a site path starting with /.');
      return;
    }
    this.set(value.trim());
  }

  async upload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.busy()) return;
    this.error.set(null);
    this.busy.set(true);
    try {
      this.set(await this.media.uploadImage(file, (stage) => this.stage.set(stage)));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'The image upload failed. Try again.');
    } finally {
      this.busy.set(false);
      this.stage.set(null);
    }
  }
}
