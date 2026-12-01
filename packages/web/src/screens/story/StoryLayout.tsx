/** Rail | reader | code panel, resizable like the conversation layout. */
import { useMemo, type ReactNode } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import type { StoryView } from '@codesplainer/shared';
import { useAppStore } from '../../store';
import { ProgressRail } from './ProgressRail';
import { StoryCodePanel } from './StoryCodePanel';

function ResizeHandle() {
  return (
    <Separator className="relative z-10 w-px shrink-0 bg-border outline-none transition-colors data-[separator=active]:bg-accent data-[separator=focus]:bg-accent data-[separator=hover]:bg-accent" />
  );
}

export function StoryLayout({
  story,
  shownChapterId,
  children,
}: {
  story: StoryView;
  shownChapterId: string | null;
  children: ReactNode;
}) {
  const railOpen = useAppStore((s) => s.sidebar.open);
  const rightPanel = useAppStore((s) => s.rightPanel);
  const workspace = useAppStore((s) => s.workspaces.find((w) => w.id === story.workspaceId));
  // Only a file of this story's workspace: a general story (no workspace) never shows the panel,
  // and the panel stays in the store, so going back to the code story shows it again.
  const code =
    rightPanel?.type === 'code' && story.workspaceId && rightPanel.workspaceId === story.workspaceId
      ? rightPanel
      : null;
  const panelIds = useMemo(
    () => [...(railOpen ? ['rail'] : []), 'reader', ...(code ? ['code'] : [])],
    [railOpen, code !== null], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const layout = useDefaultLayout({ id: 'codesplainer-story', panelIds });
  return (
    <Group
      id="codesplainer-story"
      orientation="horizontal"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
      className="h-full"
    >
      {railOpen ? (
        <>
          <Panel
            id="rail"
            defaultSize="20"
            minSize={200}
            maxSize="35"
            style={{ overflow: 'hidden' }}
            className="flex flex-col"
          >
            <ProgressRail story={story} shownChapterId={shownChapterId} />
          </Panel>
          <ResizeHandle />
        </>
      ) : null}
      <Panel id="reader" minSize="35" style={{ overflow: 'hidden' }} className="flex flex-col">
        {children}
      </Panel>
      {code ? (
        <>
          <ResizeHandle />
          <Panel
            id="code"
            defaultSize="30"
            minSize={300}
            maxSize="60"
            style={{ overflow: 'hidden' }}
            className="flex flex-col"
          >
            <StoryCodePanel panel={code} multiFolder={(workspace?.folders.length ?? 1) > 1} />
          </Panel>
        </>
      ) : null}
    </Group>
  );
}
