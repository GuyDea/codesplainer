/** The right-hand code panel of the story screen (the same CodeViewer as conversations). */
import { lazy, Suspense } from 'react';
import {
  askAboutCode,
  closeRightPanel,
  openInEditor,
  useAppStore,
  type RightPanel,
} from '../../store';
import { Spinner } from '../../ui';

const CodeViewer = lazy(() =>
  import('../../panels/CodeViewer').then((m) => ({ default: m.CodeViewer })),
);

export function StoryCodePanel({
  panel,
  multiFolder,
}: {
  panel: Extract<RightPanel, { type: 'code' }>;
  multiFolder: boolean;
}) {
  const theme = useAppStore((s) => s.resolvedTheme);
  return (
    <aside aria-label="Code" className="flex h-full min-h-0 flex-col bg-surface">
      <Suspense
        fallback={
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <Spinner />
          </div>
        }
      >
        <CodeViewer
          file={panel.file}
          loading={panel.loading}
          error={panel.error}
          range={
            panel.ref.startLine
              ? { startLine: panel.ref.startLine, endLine: panel.ref.endLine }
              : null
          }
          multiFolder={multiFolder}
          theme={theme}
          onAskSelection={(sel) =>
            askAboutCode({
              folder: panel.ref.folder,
              path: panel.ref.path,
              startLine: sel.startLine,
              endLine: sel.endLine,
            })
          }
          onOpenInEditor={(line) => void openInEditor(panel.ref, line ?? panel.ref.startLine)}
          onClose={closeRightPanel}
          className="min-h-0 flex-1"
        />
      </Suspense>
    </aside>
  );
}
