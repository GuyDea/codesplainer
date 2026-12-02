/** Reading image files picked, pasted or dropped into the ask bar. */
import { isImageMimeType, type AskImage, type ImageMimeType } from '@codesplainer/shared';

/** An image attached to the question that is not sent yet. */
export interface PendingImage {
  key: string;
  name: string;
  mimeType: ImageMimeType;
  /** Base64 without the `data:` prefix (what the server gets). */
  data: string;
  /** Data URL for the thumbnail. */
  src: string;
  size: number;
}

let counter = 0;

/** Read a (validated) image file into a pending attachment. */
export function readImageFile(file: File): Promise<PendingImage> {
  return new Promise((resolve, reject) => {
    const mimeType = file.type;
    if (!isImageMimeType(mimeType)) {
      reject(new Error('Not a supported image.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the image.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      const comma = src.indexOf(',');
      if (!src.startsWith('data:') || comma < 0) {
        reject(new Error('Could not read the image.'));
        return;
      }
      resolve({
        key: `img-${++counter}`,
        name: file.name,
        mimeType,
        data: src.slice(comma + 1),
        src,
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

/** The image files of a paste or drop (other files and text are ignored). */
export function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  return files.filter((f) => f.type.startsWith('image/'));
}

/** True when a drag carries files and every one of them is an image (a drag into the ask bar). */
export function dragHasOnlyImages(data: DataTransfer | null): boolean {
  const items = Array.from(data?.items ?? []);
  return items.length > 0 && items.every((i) => i.kind === 'file' && i.type.startsWith('image/'));
}

/** What goes into the ask request. */
export function toAskImages(images: PendingImage[]): AskImage[] {
  return images.map((i) => ({
    mimeType: i.mimeType,
    data: i.data,
    ...(i.name ? { name: i.name } : {}),
  }));
}
