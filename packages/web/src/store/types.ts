import type {
  ActivityItem,
  CodeRef,
  Conversation,
  ConversationSummary,
  DetailLevel,
  FileContent,
  GraphEntry,
  HealthResponse,
  KnowledgeView,
  ProviderId,
  ProviderInfo,
  QuizAnswer,
  Settings,
  SettingsPatch,
  StoryChangeSet,
  StorySummary,
  StoryView,
  Theme,
  UserProfile,
  Workspace,
} from '@codesplainer/shared';
import type { AskScope } from '../panels/types';
import type { EventConnectionState } from '../lib/events';
import type { TextSize } from '../lib/textSize';
import type { AppView } from '../lib/router';

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Bookkeeping that lets fetched snapshots and live events be merged without going stale. */
export interface SyncState {
  /** Incremented for every applied server event. */
  seq: number;
  /** Key ("g:<id>", "c:<id>", "w:<id>") -> seq of the last event that touched it. */
  touched: Record<string, number>;
  /** Tombstones: key -> seq of the delete event. */
  deleted: Record<string, number>;
}

/** Server data mirrored in the client (updated by fetches and SSE events). */
export interface DataState {
  providers: ProviderInfo[];
  settings: Settings | null;
  /** Local settings edits not yet confirmed by the server (re-applied over incoming settings). */
  settingsPending: SettingsPatch | null;
  workspaces: Workspace[];
  /** Workspace whose conversation summaries are held in `conversations`. */
  conversationsWorkspaceId: string | null;
  conversations: ConversationSummary[];
  /** Conversation the user is looking at (requested id, may still be loading). */
  conversationId: string | null;
  conversation: Conversation | null;
  /** graph.updated events for `conversationId` received before its first fetch completed. */
  pendingGraphs: GraphEntry[];
  /** Live activity per graph id. */
  activity: Record<string, ActivityItem[]>;
  sync: SyncState;
  /** Local user profiles (no password; see ProfilePicker). */
  profiles: UserProfile[];
  /** Server default for clients without a stored profile. */
  profilesLastUsedId: string | null;
  /** The active profile (sent with every request). */
  profileId: string | null;
  /** Story summaries of the active profile (all of them). */
  storySummaries: StorySummary[];
  storySummariesLoaded: boolean;
  /** Story the user is looking at (requested id, may still be loading). */
  storyId: string | null;
  story: StoryView | null;
  /** Change sets for `storyId` received before its first fetch completed. */
  storyBuffer: StoryChangeSet[];
  /** A revision gap was seen: refetch the story. */
  storyStale: boolean;
  /** The open story was deleted (screen shows a notice). */
  storyDeleted: boolean;
  /** Live activity per story run id. */
  storyActivity: Record<string, ActivityItem[]>;
  /** Knowledge profile of the active profile (null until loaded). */
  knowledge: KnowledgeView | null;
}

export type RightPanel =
  | { type: 'node' }
  | { type: 'edge' }
  | {
      type: 'code';
      /** The workspace the file belongs to (screens of other workspaces don't show it). */
      workspaceId: string;
      ref: CodeRef;
      file: FileContent | null;
      loading: boolean;
      error: string | null;
      /** Inspector to go back to. */
      back: 'node' | 'edge' | null;
      /** Diagram/box the code was reached from (used for "Ask about lines"). */
      context: { graphId: string; nodeId?: string } | null;
    }
  | { type: 'activity' };

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
  action?: ToastAction;
  /** ms before auto-dismiss; 0 = sticky. */
  duration: number;
}

export type SettingsTab = 'general' | 'providers';

export type DialogState =
  | { type: 'settings'; tab: SettingsTab }
  | { type: 'shortcuts' }
  | { type: 'import'; file?: File }
  | { type: 'workspace-create'; initialFolders?: string[] }
  | { type: 'workspace-edit'; workspaceId: string }
  | { type: 'raw-output'; conversationId: string; graphId: string; title: string }
  | { type: 'story-raw-output'; storyId: string; runId: string; title: string; note?: string }
  | { type: 'profiles' };

export interface ConfirmRequest {
  kind: 'confirm';
  id: number;
  title: string;
  message?: string;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export interface PromptRequest {
  kind: 'prompt';
  id: number;
  title: string;
  label?: string;
  initialValue?: string;
  placeholder?: string;
  submitLabel?: string;
  maxLength?: number;
  resolve: (value: string | null) => void;
}

export type ModalRequest = ConfirmRequest | PromptRequest;

export type SidebarTab = 'outline' | 'files' | 'chats';

export interface AskPrefs {
  /** null = settings.defaultProvider */
  provider: ProviderId | null;
  /** Last model per provider ('' = provider default). */
  models: Partial<Record<ProviderId, string>>;
  /** null = settings.detail */
  detail: DetailLevel | null;
  /** Last effort per provider ('' = the provider setting). */
  efforts?: Partial<Record<ProviderId, string>>;
  /** Last fast-mode choice per provider (absent = the provider setting). */
  fast?: Partial<Record<ProviderId, boolean>>;
}

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export interface UiState {
  connection: ConnectionStatus;
  connectionError: string | null;
  eventsState: EventConnectionState;
  health: HealthResponse | null;
  providersLoaded: boolean;
  workspacesLoaded: boolean;
  /** Loading providers/settings/workspaces failed (retry available). */
  loadError: string | null;
  conversationsStatus: LoadStatus;
  conversationStatus: LoadStatus;
  conversationError: { message: string; status: number } | null;

  /** Diagram shown by the conversation screen (resolved from the route). */
  currentGraphId: string | null;
  view: AppView;
  selection: { nodeId: string | null; edgeId: string | null };
  rightPanel: RightPanel | null;

  askPrefs: AskPrefs;
  /** null = default scope for the screen. */
  askScope: AskScope | null;
  /** Incremented to focus the ask input. */
  askFocus: number;
  /** A catch-up section to scroll to and focus once it is rendered (then cleared). */
  focusCatchUpId: string | null;
  askDraft: { text: string; nonce: number } | undefined;
  askBusy: boolean;

  sidebar: { open: boolean; tab: SidebarTab };
  outlineFilter: string;
  /** File/dir highlighted in the file explorer. */
  explorerRef: CodeRef | null;
  legendVisible: boolean;
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  /** Device-local text size (localStorage, not the server settings). */
  textSize: TextSize;

  toasts: Toast[];
  dialog: DialogState | null;
  modal: ModalRequest | null;
  paletteOpen: boolean;
  storyStatus: LoadStatus;
  storyError: { message: string; status: number } | null;
  /** Workspace ask bar mode (persisted per profile). */
  askMode: 'diagram' | 'story';
  /** Workspace ask bar: create stories without warm-up questions (persisted per profile). */
  skipWarmUp: boolean;
  /** Position of the calibration card per round id (question index; = length → summary). */
  calibrationCursor: Record<string, number>;
  /** Unsent quiz answers by `${quizId}:${questionId}` (question ids repeat across quizzes). */
  quizDrafts: Record<string, QuizAnswer>;
}

export type AppState = DataState & UiState;
