// Framework-free helpers for CMS image uploads (unit-tested without Angular).

/** Experience accepts these for purpose IMAGE (5 MB max after compression). */
export const UPLOAD_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024;
/** Source files larger than this are refused before decoding to protect the editor tab. */
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
/** Longest edge kept for web delivery; large enough for full-width heroes on 2x screens. */
export const MAX_IMAGE_EDGE = 2000;

export type ImageCheck = { ok: true } | { ok: false; reason: string };

export function checkSourceImage(file: { type: string; size: number }): ImageCheck {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return { ok: false, reason: 'Choose a JPG, PNG or WebP image.' };
  }
  if (file.size < 1) return { ok: false, reason: 'The selected file is empty.' };
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return { ok: false, reason: 'Choose an image smaller than 25 MB.' };
  return { ok: true };
}

/** Scales (width, height) down so the longest edge is at most `max`; never scales up. */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_EDGE): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Storage-safe filename (no path separators or control characters, ≤120 chars) with the encoded type's extension. */
export function uploadFilename(original: string, mimeType: string): string {
  const base = (original || 'image')
    .split(/[\\/]/).pop()!
    .replace(/(.)\.[^.]*$/, '$1')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 100) || 'image';
  return `${base}.${EXTENSIONS[mimeType] ?? 'bin'}`;
}

/** Picks the smaller acceptable encoding; keeps the original when re-encoding does not help. */
export function preferredBlob<T extends { type: string; size: number }>(original: T, encoded: T | null, resized: boolean): T {
  if (!encoded || !UPLOAD_IMAGE_TYPES.includes(encoded.type as any)) return original;
  if (resized) return encoded;
  return encoded.size < original.size ? encoded : original;
}

export function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** URLs the editor may store for an image: site-relative assets or https. */
export function acceptableImageUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (v.startsWith('/') && !v.startsWith('//')) return true;
  try {
    return new URL(v).protocol === 'https:';
  } catch {
    return false;
  }
}
