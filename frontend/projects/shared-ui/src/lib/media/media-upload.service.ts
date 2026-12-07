import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { apiFailureDetail } from '../api-errors.service';
import {
  MAX_UPLOAD_IMAGE_BYTES,
  checkSourceImage,
  fitWithin,
  hex,
  preferredBlob,
  uploadFilename,
} from './image-prep';

interface UploadSession { assetId: string; uploadUrl: string; requiredHeaders: Record<string, string>; expiresAt: string }
interface UploadedAsset { id: string; state: 'UPLOADING' | 'QUARANTINED' | 'CLEAN' | 'REJECTED'; url: string | null; version: number }
interface Download { url: string; expiresAt: string | null }

export type ImageUploadStage = 'preparing' | 'uploading' | 'scanning';

/**
 * Uploads a CMS image through the Experience file pipeline (API-114/115/116):
 * resize + WebP in the browser, presigned PUT to the quarantine bucket, completion,
 * then wait for the malware scan to promote it to public media. Resolves with the
 * permanent CDN URL (…/media/<env>/experience/image/<id>/1/<ext>).
 */
@Injectable({ providedIn: 'root' })
export class MediaUploadService {
  private readonly http = inject(HttpClient);
  /** Scan polling: every 2 s for up to 2 minutes. */
  pollIntervalMs = 2000;
  pollAttempts = 60;

  async uploadImage(file: File, onStage?: (stage: ImageUploadStage) => void): Promise<string> {
    const check = checkSourceImage(file);
    if (!check.ok) throw new Error(check.reason);
    onStage?.('preparing');
    const blob = await this.optimise(file);
    if (blob.size > MAX_UPLOAD_IMAGE_BYTES) throw new Error('The image is still larger than 5 MB after compression. Choose a smaller image.');
    const checksumSha256 = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    try {
      onStage?.('uploading');
      const upload = await firstValueFrom(this.http.post<UploadSession>('/api/v1/experience/files/uploads', {
        purpose: 'IMAGE', filename: uploadFilename(file.name, blob.type), mimeType: blob.type, size: blob.size, checksumSha256,
      }, { headers: { 'Idempotency-Key': crypto.randomUUID() } }));
      const stored = await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.requiredHeaders, body: blob, credentials: 'omit' });
      if (!stored.ok) throw new Error(`The image could not be stored (HTTP ${stored.status}). Try again.`);
      const completed = await firstValueFrom(this.http.post<UploadedAsset>(
        `/api/v1/experience/files/${encodeURIComponent(upload.assetId)}/completion`,
        { checksumSha256 },
        { headers: { 'If-Match': '"0"', 'Idempotency-Key': crypto.randomUUID() } },
      ));
      if (completed.state === 'REJECTED') throw new Error('The image did not pass the security scan. Upload a different file.');
      if (completed.state === 'CLEAN' && completed.url) return completed.url;
      onStage?.('scanning');
      return await this.waitForPublicUrl(completed.id);
    } catch (error) {
      if (error instanceof HttpErrorResponse) throw new Error(apiFailureDetail(error, 'The image upload failed. Try again.'));
      throw error;
    }
  }

  private async waitForPublicUrl(id: string): Promise<string> {
    for (let attempt = 0; attempt < this.pollAttempts; attempt++) {
      try {
        const download = await firstValueFrom(this.http.get<Download>(`/api/v1/experience/files/${encodeURIComponent(id)}/download`));
        return download.url;
      } catch (error) {
        // 409: still being scanned. Anything else (rejected, denied, unavailable) is final.
        if (!(error instanceof HttpErrorResponse) || error.status !== 409) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
    throw new Error('The image is still being scanned. Try again in a few minutes.');
  }

  /** Downscale to the delivery size and re-encode as WebP (JPEG/PNG where the browser cannot encode WebP). */
  private async optimise(file: File): Promise<Blob> {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error('The image could not be read. Choose a different file.');
    }
    try {
      const size = fitWithin(bitmap.width, bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) return file;
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const encode = (type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
      let encoded = await encode('image/webp', 0.82);
      if (!encoded || encoded.type !== 'image/webp') encoded = await encode(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
      return preferredBlob<Blob>(file, encoded, size.width !== bitmap.width || size.height !== bitmap.height);
    } finally {
      bitmap.close();
    }
  }
}
