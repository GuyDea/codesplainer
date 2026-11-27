/**
 * Globally unique ids for story blocks. Block ids (b1…) repeat in every chapter and answer, but
 * GraphCanvas caches layouts by graph id and SandboxFrame builds its document once per mount, so
 * the scope (chapter + version, or unit + attempt) is part of every id and React key.
 */
export type BlockScope =
  | { kind: 'chapter'; chapterId: string; version: number }
  | { kind: 'unit'; unitId: string; attempt: number };

export function storyGraphId(scope: BlockScope, blockId: string): string {
  return scope.kind === 'chapter'
    ? `${scope.chapterId}:v${scope.version}:${blockId}`
    : `${scope.unitId}:a${scope.attempt}:${blockId}`;
}

/** React key prefix of a sandboxed frame (the HTML hash and the mount count are appended). */
export const storyBlockKey = storyGraphId;
