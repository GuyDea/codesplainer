/**
 * A concept label inside a chip: shortened at a word boundary with "…" (`shortConceptLabel`), the
 * full label read by screen readers. Give the chip `title={label}` for the tooltip.
 */
import { shortConceptLabel } from '@codesplainer/shared';

export function ConceptText({ label }: { label: string }) {
  const short = shortConceptLabel(label);
  if (short === label) return <>{label}</>;
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{label}</span>
    </>
  );
}
