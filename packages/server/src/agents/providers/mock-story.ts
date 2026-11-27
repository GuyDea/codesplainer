/** Offline story answers for the Demo provider (filled in below). */
import { AgentError, type AgentRunResult, type StoryRunRequest } from '../types';
import type { Scan } from './mock';

export async function runMockStory(
  _req: StoryRunRequest,
  _scan: Scan,
  _started: number,
): Promise<AgentRunResult> {
  throw new AgentError('unknown', 'Story mode is not implemented in the demo provider yet.');
}
