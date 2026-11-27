/** Everything the routes need, wired up once by createApp(). */
import type { ProviderRegistry } from './agents/types';
import type { ServerConfig } from './config';
import type { EventBus, SseHub } from './events';
import type { IgnoreRulesCache } from './fs/ignore';
import type { OverviewCache } from './fs/overview';
import type { FolderPicker } from './fs/picker';
import type { GenerationService } from './jobs/generation';
import type { JobQueue } from './jobs/queue';
import type { KnowledgeService } from './knowledge/service';
import type { Logger } from './log';
import type { ConversationService } from './services/conversations';
import type { ProfileService } from './profiles/service';
import type { ExchangeService } from './services/exchange';
import type { WorkspaceService } from './services/workspaces';
import type { ConversationStore } from './storage/conversations';
import type { ProfileStore } from './storage/profiles';
import type { RunStore } from './storage/runs';
import type { SettingsStore } from './storage/settings';
import type { WorkspaceStore } from './storage/workspaces';
import type { StoryRunner } from './stories/runner';
import type { StoryService } from './stories/service';

export interface AppStores {
  settings: SettingsStore;
  workspaces: WorkspaceStore;
  conversations: ConversationStore;
  runs: RunStore;
  profiles: ProfileStore;
}

export interface AppContext {
  config: ServerConfig;
  log: Logger;
  bus: EventBus;
  hub: SseHub;
  registry: ProviderRegistry;
  stores: AppStores;
  overview: OverviewCache;
  ignoreRules: IgnoreRulesCache;
  /** Shared job queue of diagrams and story runs. */
  queue: JobQueue;
  generation: GenerationService;
  profiles: ProfileService;
  stories: StoryService;
  storyRunner: StoryRunner;
  /** Knowledge profiles (one per user profile). */
  knowledge: KnowledgeService;
  workspaces: WorkspaceService;
  conversations: ConversationService;
  exchange: ExchangeService;
  /** Native "choose folder" dialog (system dialogs, or the desktop app's own). */
  folderPicker: FolderPicker;
  /** Workspace made from the folders given on the command line (opened on first load). */
  startupWorkspaceId?: string;
}
