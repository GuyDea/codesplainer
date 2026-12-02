/**
 * Images attached to a question in the chat (conversation ask bar).
 *
 * They travel inline in the ask request (`AskBody.images`, base64), are stored by the server as
 * files under `<dataDir>/attachments/<conversationId>/` and referenced from the graph entry by
 * metadata only (`GraphEntry.attachments`). Served by
 * `GET /api/conversations/:id/attachments/:aid`. Exports leave them out.
 *
 * Only raster formats agents can read: no SVG (it can carry scripts).
 */
import { z } from 'zod';

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export const IMAGE_EXTENSIONS: Record<ImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const IMAGE_FORMAT_NAMES: Record<ImageMimeType, string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/gif': 'GIF',
  'image/webp': 'WebP',
};

export const ATTACHMENT_LIMITS = {
  /** Images per question. */
  maxImages: 4,
  /** Decoded size of one image. */
  maxImageBytes: 5 * 1024 * 1024,
} as const;

/** Length of the base64 text for `bytes` bytes (with padding). */
export function maxBase64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

export function isImageMimeType(value: unknown): value is ImageMimeType {
  return typeof value === 'string' && (IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

/** "PNG", "JPEG", ... for messages. */
export function imageFormatName(mimeType: ImageMimeType): string {
  return IMAGE_FORMAT_NAMES[mimeType];
}

export const attachmentIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** A stored attachment (metadata only; the bytes live in the data dir). */
export const attachmentSchema = z.object({
  id: attachmentIdSchema,
  mimeType: z.enum(IMAGE_MIME_TYPES),
  /** Original file name, if the browser had one (pasted screenshots often do not). */
  name: z.string().max(200).optional(),
  /** Decoded size in bytes. */
  size: z.number().int().positive(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

/** An image sent with a question (base64 without the `data:` prefix). */
export const askImageSchema = z.object({
  mimeType: z.enum(IMAGE_MIME_TYPES),
  data: z
    .string()
    .min(1)
    .max(maxBase64Length(ATTACHMENT_LIMITS.maxImageBytes))
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Image data must be base64.'),
  name: z.string().trim().max(200).optional(),
});
export type AskImage = z.infer<typeof askImageSchema>;

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  return prefix.every((b, i) => bytes[offset + i] === b);
}

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** The image type from the file's magic bytes (null when it is none of the accepted formats). */
export function sniffImageMime(bytes: Uint8Array): ImageMimeType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * Client-side check before a file is attached: a user-facing message, or null when it is fine.
 * `currentCount` = images already attached to the question.
 */
export function checkImageFile(
  file: { type: string; size: number; name?: string },
  currentCount: number,
): string | null {
  if (currentCount >= ATTACHMENT_LIMITS.maxImages) {
    return `You can attach up to ${ATTACHMENT_LIMITS.maxImages} images.`;
  }
  if (!isImageMimeType(file.type)) return 'Only PNG, JPEG, GIF and WebP images can be attached.';
  if (file.size > ATTACHMENT_LIMITS.maxImageBytes) {
    const name = file.name ? `“${file.name}”` : 'The image';
    return `${name} is larger than ${megabytes(ATTACHMENT_LIMITS.maxImageBytes)}.`;
  }
  if (file.size <= 0) return 'The image is empty.';
  return null;
}
