import { describe, expect, it } from 'vitest';
import {
  askBodySchema,
  askImageSchema,
  ATTACHMENT_LIMITS,
  checkImageFile,
  maxBase64Length,
  sniffImageMime,
  toConversationExport,
  type Conversation,
} from '../src';

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16);
const GIF = bytes(...ascii('GIF89a'), 1, 0);
const WEBP = bytes(...ascii('RIFF'), 0x24, 0, 0, 0, ...ascii('WEBPVP8 '));

describe('image attachments', () => {
  it('sniffs the accepted formats from their magic bytes', () => {
    expect(sniffImageMime(PNG)).toBe('image/png');
    expect(sniffImageMime(JPEG)).toBe('image/jpeg');
    expect(sniffImageMime(GIF)).toBe('image/gif');
    expect(sniffImageMime(bytes(...ascii('GIF87a')))).toBe('image/gif');
    expect(sniffImageMime(WEBP)).toBe('image/webp');
    expect(sniffImageMime(bytes(...ascii('<svg xmlns="http://www.w3.org/2000/svg">')))).toBeNull();
    expect(sniffImageMime(bytes(...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')))).toBeNull();
    expect(sniffImageMime(bytes(0x89, 0x50))).toBeNull();
    expect(sniffImageMime(new Uint8Array())).toBeNull();
  });

  it('askImageSchema accepts base64 raster images only, within the size limit', () => {
    const data = Buffer.from(PNG).toString('base64');
    expect(askImageSchema.safeParse({ mimeType: 'image/png', data, name: 'a.png' }).success).toBe(
      true,
    );
    expect(askImageSchema.safeParse({ mimeType: 'image/svg+xml', data }).success).toBe(false);
    expect(askImageSchema.safeParse({ mimeType: 'image/png', data: 'not base64!' }).success).toBe(
      false,
    );
    expect(askImageSchema.safeParse({ mimeType: 'image/png', data: '' }).success).toBe(false);
    const tooBig = 'A'.repeat(maxBase64Length(ATTACHMENT_LIMITS.maxImageBytes) + 4);
    expect(askImageSchema.safeParse({ mimeType: 'image/png', data: tooBig }).success).toBe(false);
  });

  it('askBodySchema takes up to 4 images', () => {
    const image = { mimeType: 'image/png', data: Buffer.from(PNG).toString('base64') };
    const body = (n: number) => ({
      question: 'What does this screen do?',
      origin: { type: 'question' },
      images: Array.from({ length: n }, () => image),
    });
    expect(askBodySchema.safeParse(body(4)).success).toBe(true);
    expect(askBodySchema.safeParse(body(5)).success).toBe(false);
    expect(askBodySchema.parse({ question: 'q', origin: { type: 'question' } }).images).toBe(
      undefined,
    );
  });

  it('checkImageFile explains why a file cannot be attached', () => {
    expect(checkImageFile({ type: 'image/png', size: 1000, name: 'a.png' }, 0)).toBeNull();
    expect(checkImageFile({ type: 'image/svg+xml', size: 10 }, 0)).toBe(
      'Only PNG, JPEG, GIF and WebP images can be attached.',
    );
    expect(checkImageFile({ type: 'image/jpeg', size: 6 * 1024 * 1024, name: 'big.jpg' }, 0)).toBe(
      '“big.jpg” is larger than 5 MB.',
    );
    expect(checkImageFile({ type: 'image/png', size: 10 }, 4)).toBe(
      'You can attach up to 4 images.',
    );
  });

  it('conversation exports leave attachments out', () => {
    const conv: Conversation = {
      id: 'c1',
      title: 'Q',
      workspaceId: 'w1',
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      graphs: [
        {
          id: 'g1',
          origin: { type: 'question' },
          question: 'What is this?',
          status: 'error',
          provider: 'mock',
          detail: 'balanced',
          warnings: [],
          createdAt: '2025-01-01T00:00:00.000Z',
          activity: [],
          attempt: 1,
          attachments: [{ id: 'a1', mimeType: 'image/png', name: 'shot.png', size: 12 }],
        },
      ],
    };
    const file = toConversationExport(conv, { name: 'Demo', folders: [] });
    expect(file.conversation.graphs[0]).toBeDefined();
    expect('attachments' in (file.conversation.graphs[0] ?? {})).toBe(false);
    expect(conv.graphs[0]?.attachments).toHaveLength(1);
  });
});
