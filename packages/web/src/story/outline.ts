/**
 * "On this page": the sections of a chapter, in reading order. Headings come from the prose
 * blocks' markdown (parsed like the renderer does, so the n-th heading here is the n-th heading
 * on screen); diagrams, visualisations and playgrounds are listed by their title, one level
 * below the heading they follow.
 */
import type { Block } from '@codesplainer/shared';
import { blockAnchorId, headingAnchorId } from './blocks/ids';
import { parseMarkdown, type Inline } from './markdown/parse';

export type OutlineKind = 'heading' | 'diagram' | 'html' | 'playground';

export interface OutlineItem {
  /** DOM id of the target (headingAnchorId / blockAnchorId). */
  id: string;
  label: string;
  /** Indentation: 0 = `###`, 1 = `####`; a block is one level below the heading before it. */
  depth: 0 | 1 | 2;
  kind: OutlineKind;
}

/** The plain text of inline markdown. */
export function inlineText(nodes: Inline[]): string {
  return nodes
    .map((n) => (n.type === 'text' || n.type === 'code' ? n.text : inlineText(n.children)))
    .join('');
}

export function chapterOutline(blocks: Block[]): OutlineItem[] {
  const items: OutlineItem[] = [];
  let headingDepth: 0 | 1 | null = null;
  for (const b of blocks) {
    if (b.type === 'prose') {
      let n = 0;
      for (const md of parseMarkdown(b.markdown)) {
        if (md.type !== 'heading') continue;
        const id = headingAnchorId(b.id, n++);
        const label = inlineText(md.children).trim();
        if (!label) continue;
        headingDepth = md.level === 3 ? 0 : 1;
        items.push({ id, label, depth: headingDepth, kind: 'heading' });
      }
      continue;
    }
    if (b.type === 'code' || b.type === 'snippet') continue;
    const label = (b.type === 'diagram' ? b.spec.title : b.title).trim();
    if (!label) continue;
    items.push({
      id: blockAnchorId(b.id),
      label,
      depth: headingDepth === null ? 0 : headingDepth === 0 ? 1 : 2,
      kind: b.type,
    });
  }
  return items;
}
