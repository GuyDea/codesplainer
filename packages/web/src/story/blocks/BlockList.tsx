/** Renders a list of story blocks, each in its own labelled section. */
import type { Block, CodeRef } from '@codesplainer/shared';
import { CodeBlock, type ReadFile } from './CodeBlock';
import { DiagramBlock } from './DiagramBlock';
import { HtmlBlock } from './HtmlBlock';
import { storyGraphId, type BlockScope } from './ids';
import { PlaygroundBlock } from './PlaygroundBlock';
import { ProseBlock } from './ProseBlock';
import { SnippetBlock } from './SnippetBlock';

const LABELS: Record<Block['type'], string> = {
  prose: 'Text',
  diagram: 'Diagram',
  code: 'Code',
  snippet: 'Example',
  html: 'Visualisation',
  playground: 'Playground',
};

export interface BlockListProps {
  blocks: Block[];
  scope: BlockScope;
  /** null for general stories: no code panel, boxes only offer "Ask about this". */
  workspaceId: string | null;
  onOpenRef?: (ref: CodeRef) => void;
  onAsk?: (text: string) => void;
  /** Static preview (dev playground): code blocks read through this. */
  readFile?: ReadFile;
}

export function BlockList({
  blocks,
  scope,
  workspaceId,
  onOpenRef,
  onAsk,
  readFile,
}: BlockListProps) {
  return (
    <div className="flex flex-col gap-5">
      {blocks.map((b) => (
        <section
          key={storyGraphId(scope, b.id)}
          aria-label={LABELS[b.type]}
          data-block-type={b.type}
        >
          {b.type === 'prose' ? (
            <ProseBlock block={b} />
          ) : b.type === 'diagram' ? (
            <DiagramBlock
              block={b}
              scope={scope}
              {...(onOpenRef && workspaceId ? { onOpenRef } : {})}
              {...(onAsk ? { onAsk } : {})}
            />
          ) : b.type === 'code' ? (
            <CodeBlock block={b} workspaceId={workspaceId} {...(readFile ? { readFile } : {})} />
          ) : b.type === 'snippet' ? (
            <SnippetBlock block={b} />
          ) : b.type === 'html' ? (
            <HtmlBlock block={b} scope={scope} />
          ) : (
            <PlaygroundBlock block={b} scope={scope} />
          )}
        </section>
      ))}
    </div>
  );
}
