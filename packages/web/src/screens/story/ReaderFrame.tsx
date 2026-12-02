/**
 * The story reader's frame (styles.css `.reader-frame`): the chapter article, plus the margin
 * column on wide readers (`margin`). Notices above the chapter and the ask bar use the same frame
 * with ReaderText, so their edges line up with the chapter's text.
 */
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function ReaderFrame({
  margin = false,
  aside,
  className,
  children,
}: {
  /** Reserve the margin column (when the reader is wide enough). */
  margin?: boolean;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('reader-frame', margin && 'reader-frame-margin', className)}>
      {children}
      {aside}
    </div>
  );
}

/** Content on the text track of a ReaderFrame (aligned with a chapter's prose). */
export function ReaderText({
  margin = false,
  className,
  children,
}: {
  margin?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <ReaderFrame margin={margin} className={className}>
      <div className="reader-grid">
        <div>{children}</div>
      </div>
    </ReaderFrame>
  );
}
