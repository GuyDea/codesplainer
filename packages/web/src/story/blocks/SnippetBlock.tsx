import { SNIPPET_LANGUAGES, type SnippetBlock as SnippetBlockData } from '@codesplainer/shared';
import { useAppStore } from '../../store';
import { Badge } from '../../ui';
import { CodeExcerpt } from './CodeExcerpt';

export function SnippetBlock({ block }: { block: SnippetBlockData }) {
  const theme = useAppStore((s) => s.resolvedTheme);
  const ext = block.language === 'text' ? undefined : SNIPPET_LANGUAGES[block.language];
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="flex items-center gap-2 text-xs text-muted">
        <Badge tone="warn">Illustrative, not from your code</Badge>
        {block.caption ? <span>{block.caption}</span> : null}
      </figcaption>
      <CodeExcerpt
        text={block.code}
        firstLine={1}
        highlightLines={[]}
        {...(ext ? { languageHint: { path: `snippet.${ext}`, hint: block.language } } : {})}
        theme={theme}
        ariaLabel={`Illustrative ${block.language} snippet`}
      />
    </figure>
  );
}
