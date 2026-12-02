/**
 * Rail | reader | code panel, resizable like the conversation layout. The rail is at most 35 %
 * and at most 22rem (a list of chapter titles; the percentage alone made it 688 px on a 3440 px
 * screen).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import type { StoryView } from '@codesplainer/shared';
import { currentTextScale, TEXT_SCALE } from '../../lib/textSize';
import { useAppStore } from '../../store';
import { ProgressRail } from './ProgressRail';
import { StoryCodePanel } from './StoryCodePanel';

export const RAIL_MAX_REM = 22;
export const RAIL_MAX_PERCENT = 35;

/** The rail's maxSize: the smaller of 35 % (of the window, which the story layout spans) and 22rem. */
export function railMaxSize(windowWidth: number, remPx: number): string {
  return (windowWidth * RAIL_MAX_PERCENT) / 100 < RAIL_MAX_REM * remPx
    ? String(RAIL_MAX_PERCENT)
    : `${RAIL_MAX_REM}rem`;
}

function useRailMaxSize(): string {
  const textSize = useAppStore((s) => s.textSize);
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // The browser's base size times the chosen scale (the <html> scale is applied in an effect,
  // possibly after this render).
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return railMaxSize(width, (root / currentTextScale()) * TEXT_SCALE[textSize]);
}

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
  const railMax = useRailMaxSize();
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
            maxSize={railMax}
            style={{ overflow: 'hidden' }}
            className="flex flex-col"
          >
            <ProgressRail story={story} shownChapterId={shownChapterId} />
          </Panel>
          <ResizeHandle />
        </>
      ) : null}
      {/* The reader is the `reader` container: its width (not the window's) decides the margin
          column (styles.css `reader-wide:`), so it follows rail and code panel resizes. */}
      <Panel
        id="reader"
        minSize="35"
        style={{ overflow: 'hidden' }}
        className="@container/reader flex flex-col"
      >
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
