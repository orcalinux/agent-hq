import type { ChatImageAttachment, ChatImageMime } from '@/types';

export const ALLOWED_IMAGE_MIMES = new Set<ChatImageMime>(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const MAX_CHAT_IMAGES = 4;
export const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 2048;
const DOWNSCALE_BYTES_THRESHOLD = 1.5 * 1024 * 1024;

export function isAllowedImageMime(mime: string): mime is ChatImageMime {
  return ALLOWED_IMAGE_MIMES.has(mime as ChatImageMime);
}

export function formatImageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uid(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function readFileAsDataUrl(file: File): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
      reader.readAsDataURL(file);
    });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:${file.type || 'image/png'};base64,${btoa(binary)}`;
}

function splitDataUrl(dataUrl: string, fallbackMime: ChatImageMime): { mimeType: ChatImageMime; data: string } {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl.trim());
  if (!match) return { mimeType: fallbackMime, data: '' };
  const mime = isAllowedImageMime(match[1]) ? match[1] : fallbackMime;
  return { mimeType: mime, data: match[2].replace(/\s+/g, '') };
}

async function decodeAndMaybeDownscale(
  dataUrl: string,
  mimeType: ChatImageMime,
  rawBytes: number,
): Promise<{ mimeType: ChatImageMime; data: string; sizeBytes: number; width?: number; height?: number }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const split = splitDataUrl(dataUrl, mimeType);
    return { mimeType: split.mimeType, data: split.data, sizeBytes: rawBytes };
  }
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = dataUrl;
  });
  if (!img || !img.naturalWidth || !img.naturalHeight) {
    const split = splitDataUrl(dataUrl, mimeType);
    return { mimeType: split.mimeType, data: split.data, sizeBytes: rawBytes };
  }

  const { naturalWidth: w, naturalHeight: h } = img;
  const maxSide = Math.max(w, h);
  const needsDownscale = mimeType !== 'image/gif' && (maxSide > MAX_IMAGE_DIMENSION || rawBytes > DOWNSCALE_BYTES_THRESHOLD);
  if (!needsDownscale) {
    const split = splitDataUrl(dataUrl, mimeType);
    return { mimeType: split.mimeType, data: split.data, sizeBytes: rawBytes, width: w, height: h };
  }

  const scale = maxSide > MAX_IMAGE_DIMENSION ? MAX_IMAGE_DIMENSION / maxSide : 1;
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const split = splitDataUrl(dataUrl, mimeType);
    return { mimeType: split.mimeType, data: split.data, sizeBytes: rawBytes, width: w, height: h };
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const targetMime: ChatImageMime = mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
  const encoded = canvas.toDataURL(targetMime, targetMime === 'image/jpeg' ? 0.88 : undefined);
  const split = splitDataUrl(encoded, targetMime);
  const approxBytes = Math.floor((split.data.length * 3) / 4);
  if (!split.data || (approxBytes >= rawBytes && maxSide <= MAX_IMAGE_DIMENSION)) {
    const orig = splitDataUrl(dataUrl, mimeType);
    return { mimeType: orig.mimeType, data: orig.data, sizeBytes: rawBytes, width: w, height: h };
  }
  return { mimeType: split.mimeType, data: split.data, sizeBytes: approxBytes, width: targetW, height: targetH };
}

export async function prepareImageAttachments(
  files: File[],
  existingCount: number,
): Promise<{ added: ChatImageAttachment[]; errors: string[] }> {
  const added: ChatImageAttachment[] = [];
  const errors: string[] = [];
  let remaining = Math.max(0, MAX_CHAT_IMAGES - existingCount);

  for (const file of files) {
    const name = file.name || 'pasted-image.png';
    if (remaining <= 0) {
      errors.push(`Up to ${MAX_CHAT_IMAGES} images can be attached to a single message.`);
      break;
    }
    if (!isAllowedImageMime(file.type)) {
      errors.push(`"${name}" is not a supported image format (PNG, JPEG, WebP, or GIF).`);
      continue;
    }
    if (file.size > MAX_IMAGE_FILE_BYTES) {
      errors.push(`"${name}" exceeds the ${formatImageSize(MAX_IMAGE_FILE_BYTES)} per-image limit.`);
      continue;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const processed = await decodeAndMaybeDownscale(dataUrl, file.type, file.size);
      if (!processed.data) {
        errors.push(`Could not read "${name}".`);
        continue;
      }
      added.push({
        id: uid(),
        name,
        mimeType: processed.mimeType,
        data: processed.data,
        sizeBytes: processed.sizeBytes,
        width: processed.width,
        height: processed.height,
      });
      remaining -= 1;
    } catch (err) {
      errors.push((err as Error).message || `Could not attach "${name}".`);
    }
  }
  return { added, errors };
}
