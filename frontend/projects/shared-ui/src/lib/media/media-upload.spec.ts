import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptableImageUrl, checkSourceImage, fitWithin, preferredBlob, uploadFilename } from './image-prep';
import { MediaUploadService } from './media-upload.service';

describe('image preparation', () => {
  it('accepts only JPG, PNG and WebP sources within the size limit', () => {
    expect(checkSourceImage({ type: 'image/png', size: 10 }).ok).toBe(true);
    expect(checkSourceImage({ type: 'image/gif', size: 10 }).ok).toBe(false);
    expect(checkSourceImage({ type: 'image/svg+xml', size: 10 }).ok).toBe(false);
    expect(checkSourceImage({ type: 'image/jpeg', size: 0 }).ok).toBe(false);
    expect(checkSourceImage({ type: 'image/jpeg', size: 26 * 1024 * 1024 }).ok).toBe(false);
  });

  it('scales the longest edge down to 2000 px and never up', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(1200, 5000)).toEqual({ width: 480, height: 2000 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('builds storage-safe filenames with the encoded extension', () => {
    expect(uploadFilename('Hero shot (final).PNG', 'image/webp')).toBe('Hero-shot-final.webp');
    expect(uploadFilename('../../etc/passwd', 'image/jpeg')).toBe('passwd.jpg');
    expect(uploadFilename('', 'image/png')).toBe('image.png');
    expect(uploadFilename('x'.repeat(300) + '.jpg', 'image/webp').length).toBeLessThanOrEqual(120);
  });

  it('keeps the original when re-encoding is not smaller and nothing was resized', () => {
    const original = { type: 'image/jpeg', size: 100 };
    expect(preferredBlob(original, { type: 'image/webp', size: 60 }, false).size).toBe(60);
    expect(preferredBlob(original, { type: 'image/webp', size: 160 }, false)).toBe(original);
    expect(preferredBlob(original, { type: 'image/webp', size: 160 }, true).size).toBe(160);
    expect(preferredBlob(original, { type: 'image/bmp', size: 10 }, true)).toBe(original);
    expect(preferredBlob(original, null, true)).toBe(original);
  });

  it('allows only https or site-relative image URLs', () => {
    expect(acceptableImageUrl('https://stage.nigson.com/media/stage/experience/image/x/1/webp')).toBe(true);
    expect(acceptableImageUrl('/assets/hero.jpg')).toBe(true);
    expect(acceptableImageUrl('')).toBe(true);
    expect(acceptableImageUrl('http://example.com/a.jpg')).toBe(false);
    expect(acceptableImageUrl('javascript:alert(1)')).toBe(false);
    expect(acceptableImageUrl('//evil.example/a.jpg')).toBe(false);
  });
});

describe('MediaUploadService', () => {
  const asset = '0198c2a4-1b2c-7d3e-8f90-123456789abc';
  const cdn = `https://stage.nigson.com/media/stage/experience/image/${asset}/1/webp`;

  function service(http: any) {
    const instance: any = Object.create(MediaUploadService.prototype);
    instance.http = http;
    instance.pollIntervalMs = 0;
    instance.pollAttempts = 3;
    instance.optimise = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }));
    return instance as MediaUploadService;
  }
  const file = () => new File([new Uint8Array([9, 9, 9, 9])], 'Hero.png', { type: 'image/png' });
  const session = { assetId: asset, uploadUrl: 'https://quarantine.example/put', requiredHeaders: { 'Content-Type': 'image/webp' }, expiresAt: '2026-12-07T00:00:00Z' };

  afterEach(() => vi.unstubAllGlobals());

  it('uploads the optimised image and returns the CDN URL from completion', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const http = {
      post: vi.fn()
        .mockReturnValueOnce(of(session))
        .mockReturnValueOnce(of({ id: asset, state: 'CLEAN', url: cdn, version: 2 })),
      get: vi.fn(),
    };
    const stages: string[] = [];
    await expect(service(http).uploadImage(file(), (s) => stages.push(s))).resolves.toBe(cdn);
    const [path, body, options] = http.post.mock.calls[0];
    expect(path).toBe('/api/v1/experience/files/uploads');
    expect(body).toMatchObject({ purpose: 'IMAGE', filename: 'Hero.webp', mimeType: 'image/webp', size: 3 });
    expect(body.checksumSha256).toBe('039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
    expect(options.headers['Idempotency-Key']).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(session.uploadUrl, expect.objectContaining({ method: 'PUT', headers: session.requiredHeaders, credentials: 'omit' }));
    expect(http.post.mock.calls[1][0]).toBe(`/api/v1/experience/files/${asset}/completion`);
    expect(http.post.mock.calls[1][2].headers['If-Match']).toBe('"0"');
    expect(http.get).not.toHaveBeenCalled();
    expect(stages).toEqual(['preparing', 'uploading']);
  });

  it('waits for the scan, retrying only while the asset is pending', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 })));
    const pending = new HttpErrorResponse({ status: 409 });
    const http = {
      post: vi.fn().mockReturnValueOnce(of(session)).mockReturnValueOnce(of({ id: asset, state: 'QUARANTINED', url: null, version: 1 })),
      get: vi.fn().mockReturnValueOnce(throwError(() => pending)).mockReturnValueOnce(of({ url: cdn, expiresAt: null })),
    };
    await expect(service(http).uploadImage(file())).resolves.toBe(cdn);
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('reports a rejected scan instead of polling forever', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 })));
    const rejected = new HttpErrorResponse({ status: 422, error: { code: 'FILES_RULE_VIOLATION', detail: 'The file did not pass the security scan.' } });
    const http = {
      post: vi.fn().mockReturnValueOnce(of(session)).mockReturnValueOnce(of({ id: asset, state: 'QUARANTINED', url: null, version: 1 })),
      get: vi.fn().mockReturnValue(throwError(() => rejected)),
    };
    await expect(service(http).uploadImage(file())).rejects.toThrow();
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('stops when storage refuses the upload and never completes the asset', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403 })));
    const http = { post: vi.fn().mockReturnValueOnce(of(session)), get: vi.fn() };
    await expect(service(http).uploadImage(file())).rejects.toThrow('HTTP 403');
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('refuses unsupported files before contacting the server', async () => {
    const http = { post: vi.fn(), get: vi.fn() };
    await expect(service(http).uploadImage(new File(['x'], 'a.gif', { type: 'image/gif' }))).rejects.toThrow('JPG, PNG or WebP');
    expect(http.post).not.toHaveBeenCalled();
  });
});
