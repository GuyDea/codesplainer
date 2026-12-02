import { useState } from 'react';
import { ImageOff, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { Dialog } from '../ui';

export interface AttachmentThumb {
  key: string;
  src: string;
  /** File name ('' for pasted images without one). */
  name: string;
}

const label = (t: AttachmentThumb, i: number) => t.name || `Image ${i + 1}`;

/**
 * Image thumbnails: pending attachments in the ask bar (with remove buttons) or the images sent
 * with a question (click opens the full image in a dialog).
 */
export function AttachmentStrip({
  items,
  onRemove,
  openable = false,
  size = 'md',
  className,
}: {
  items: AttachmentThumb[];
  onRemove?: (key: string) => void;
  /** Click opens the full-size image. */
  openable?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [broken, setBroken] = useState<Record<string, true>>({});
  if (!items.length) return null;
  const shown = open === null ? undefined : items[open];
  const box = size === 'sm' ? 'size-10' : 'size-14';
  return (
    <>
      <ul aria-label="Attached images" className={cn('flex flex-wrap gap-2', className)}>
        {items.map((item, i) => {
          const name = label(item, i);
          const image = broken[item.key] ? (
            <span
              role="img"
              aria-label={`${name} (image not available)`}
              className={cn(
                'flex items-center justify-center rounded-md border border-border bg-surface-2 text-subtle',
                box,
              )}
            >
              <ImageOff size={16} aria-hidden />
            </span>
          ) : (
            <img
              src={item.src}
              alt={name}
              onError={() => setBroken((b) => ({ ...b, [item.key]: true }))}
              className={cn('rounded-md border border-border bg-surface-2 object-cover', box)}
            />
          );
          return (
            <li key={item.key} className="group relative" title={name}>
              {openable && !broken[item.key] ? (
                <button
                  type="button"
                  onClick={() => setOpen(i)}
                  aria-label={`Show ${name}`}
                  className="block rounded-md focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  {image}
                </button>
              ) : (
                image
              )}
              {onRemove ? (
                <button
                  type="button"
                  onClick={() => onRemove(item.key)}
                  aria-label={`Remove ${name}`}
                  title={`Remove ${name}`}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-surface text-muted shadow-card transition-colors hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  <X size={12} aria-hidden />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {shown ? (
        <Dialog open onClose={() => setOpen(null)} title={label(shown, open ?? 0)} size="xl">
          <img
            src={shown.src}
            alt={label(shown, open ?? 0)}
            className="mx-auto max-h-[70vh] max-w-full rounded-md object-contain"
          />
        </Dialog>
      ) : null}
    </>
  );
}
