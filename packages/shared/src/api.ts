/**
 * HTTP API contract (all JSON, base path /api). Request bodies are validated with these schemas on
 * the server; the web client uses the inferred types.
 *
 *  GET    /api/health                                   -> HealthResponse
 *  GET    /api/providers                                -> { providers: ProviderInfo[] }
 *  POST   /api/providers/refresh                        -> { providers: ProviderInfo[] }   (re-detect CLIs)
 *  POST   /api/providers/:id/test                       -> ProviderTestResponse            (tiny smoke prompt)
 *  GET    /api/settings                                 -> Settings
 *  PUT    /api/settings        SettingsPatch            -> Settings
 *
 *  GET    /api/fs/browse?path=<abs>&hidden=0|1          -> BrowseResult  (directories only; default = home)
 *  POST   /api/fs/check        FsCheckBody              -> FsCheckResponse
 *  POST   /api/fs/pick-folder                           -> { paths: string[] }  (native dialog if available; [] if cancelled/unsupported)
 *
 *  GET    /api/workspaces                               -> { workspaces: Workspace[] }
 *  POST   /api/workspaces      CreateWorkspaceBody      -> Workspace
 *  GET    /api/workspaces/:id                           -> Workspace
 *  PATCH  /api/workspaces/:id  UpdateWorkspaceBody      -> Workspace
 *  DELETE /api/workspaces/:id                           -> { ok: true }   (also deletes its conversations)
 *  GET    /api/workspaces/:id/overview?refresh=0|1      -> WorkspaceOverview
 *  GET    /api/workspaces/:id/dir?folder=&path=         -> DirListing
 *  GET    /api/workspaces/:id/file?folder=&path=        -> FileContent
 *  POST   /api/workspaces/:id/open  OpenInEditorBody    -> { ok: true, command: string }
 *
 *  GET    /api/conversations?workspaceId=               -> { conversations: ConversationSummary[] }
 *  POST   /api/conversations   CreateConversationBody   -> Conversation
 *  GET    /api/conversations/:id                        -> Conversation
 *  PATCH  /api/conversations/:id  UpdateConversationBody -> Conversation
 *  DELETE /api/conversations/:id                        -> { ok: true }
 *  POST   /api/conversations/:id/duplicate              -> Conversation
 *  POST   /api/conversations/:id/ask  AskBody           -> { graph: GraphEntry }  (body up to 32 MiB: images)
 *  GET    /api/conversations/:id/attachments/:aid       -> image bytes (an attachment of one of its entries)
 *  POST   /api/conversations/:id/graphs/:gid/retry  RetryBody -> { graph: GraphEntry }
 *  POST   /api/conversations/:id/graphs/:gid/cancel     -> { graph: GraphEntry }
 *  PATCH  /api/conversations/:id/graphs/:gid  UpdateGraphBody -> { graph: GraphEntry }
 *  DELETE /api/conversations/:id/graphs/:gid            -> { deleted: string[] }  (graph + descendants)
 *  GET    /api/conversations/:id/graphs/:gid/activity   -> { activity: ActivityItem[] }  (full live log)
 *  GET    /api/conversations/:id/graphs/:gid/raw        -> RawOutputResponse
 *  GET    /api/conversations/:id/export?format=json|md  -> file download (ConversationExport | markdown)
 *  GET    /api/workspaces/:id/export                    -> file download (WorkspaceBundle; includes the
 *                                                          header profile's stories when the header is sent)
 *  POST   /api/import          ImportBody               -> ImportResponse  (story files need the profile header)
 *
 *  Profiles (local, no password; see profiles.ts):
 *  GET    /api/profiles                                 -> ProfilesResponse
 *  POST   /api/profiles        ProfileBody              -> UserProfile (201; 409 at 20 profiles)
 *  PATCH  /api/profiles/:pid   ProfileBody              -> UserProfile
 *  DELETE /api/profiles/:pid                            -> { ok: true }   (409 for the last profile)
 *  POST   /api/profiles/:pid/activate                   -> { ok: true }   (server default for new clients)
 *
 *  Stories (every route needs the `x-codesplainer-profile` header; other profiles' stories are 404):
 *  GET    /api/stories?workspaceId=&kind=               -> { stories: StorySummary[] }  (newest first)
 *  POST   /api/stories         CreateStoryBody          -> StoryView (201)
 *  GET    /api/stories/:id                              -> StoryView (live activity of pending runs)
 *  PATCH  /api/stories/:id     UpdateStoryBody          -> StoryChangeSet
 *  DELETE /api/stories/:id                              -> { ok: true }
 *  GET    /api/stories/:id/export                       -> file download (StoryExportFile)
 *  POST   /api/stories/:id/runs/:runId/cancel           -> StoryChangeSet
 *  POST   /api/stories/:id/runs/:runId/retry  StoryRetryBody -> StoryChangeSet
 *  GET    /api/stories/:id/runs/:runId/activity         -> { activity: ActivityItem[] }
 *  GET    /api/stories/:id/runs/:runId/raw              -> RawOutputResponse
 *  POST   /api/stories/:id/chapters/:cid/generate  StoryRunOptions -> StoryChangeSet
 *  POST   /api/stories/:id/chapters/:cid/regenerate  RegenerateBody -> StoryChangeSet
 *  PATCH  /api/stories/:id/chapters/:cid  UpdateChapterBody -> StoryChangeSet
 *  POST   /api/stories/:id/chapters/:cid/ask  StoryAskBody  -> StoryChangeSet
 *  DELETE /api/stories/:id/followups/:fid               -> StoryChangeSet
 *  POST   /api/stories/:id/calibration  CalibrationBody  -> StoryChangeSet  (409 when the round isn't open)
 *  POST   /api/stories/:id/calibration/skip             -> StoryChangeSet  ("Skip, just explain"; 409 when not calibrating)
 *  POST   /api/stories/:id/chapters/:cid/calibration  CalibrationBody -> StoryChangeSet  (mid-story questions)
 *  POST   /api/stories/:id/chapters/:cid/calibration/skip  -> StoryChangeSet
 *  POST   /api/stories/:id/assumptions/:aid/correct  CorrectAssumptionBody -> StoryChangeSet
 *                                                          ("I don't actually know this": catch-up / prerequisite chapter)
 *  POST   /api/stories/:id/assumptions/:aid/confirm     -> StoryChangeSet  ("Yes, I know this")
 *  DELETE /api/stories/:id/catchups/:cuid               -> StoryChangeSet
 *
 *  Control questions (answer keys never leave the server; see quiz.ts):
 *  POST   /api/stories/:id/chapters/:cid/quizzes  CreateQuizBody -> StoryChangeSet
 *                                                          ("Test my understanding"; `anotherOf` = "Try another
 *                                                          question": one new question on the stored concept, and
 *                                                          the source question is revealed in the same commit.
 *                                                          409 while the chapter can't be used, a quiz is being
 *                                                          written, or 5 quizzes with none evictable; anotherOf
 *                                                          needs an answered source without a pending grading)
 *  POST   /api/stories/:id/quizzes/:qid/questions/:qn/answer  QuizAnswerBody -> StoryChangeSet
 *                                                          (400 malformed; 409 closed / grading pending / 3 graded
 *                                                          attempts; an errored latest attempt is replaced)
 *  POST   /api/stories/:id/quizzes/:qid/questions/:qn/reveal   -> StoryChangeSet  (also "Move on"; needs ≥ 1
 *                                                          attempt of any status, 409 "Wait for the grading to
 *                                                          finish." while the latest attempt is grading)
 *  POST   /api/stories/:id/quizzes/:qid/questions/:qn/reexplain  StoryRunOptions -> StoryChangeSet
 *                                                          (catch-up on the misconception; 409 without a wrong
 *                                                          answer / at the cap)
 *  Retrying a grading run (POST …/runs/:runId/retry) needs the question to be open (409 "This question is
 *  closed.") and the errored attempt to be the latest. Raw output of a quiz or grading run is 409 while a
 *  question it could give away is open or its concept is still secret. Secrets are per chapter: only that
 *  question's quiz evidence is withheld from GET /api/knowledge; the same concept label can still reach the
 *  profile through calibration, `explains` on mark understood, assumptions or quizzes of other chapters.
 *
 *  Knowledge profile of the header's profile (every route needs `x-codesplainer-profile`):
 *  GET    /api/knowledge                                -> KnowledgeView
 *  POST   /api/knowledge/entries  KnowledgeEntryBody    -> KnowledgeEntry (manual; an existing key is updated)
 *  PATCH  /api/knowledge/entries/:eid  KnowledgePatchBody -> KnowledgeEntry (level → confirmed; confirm keeps it)
 *  DELETE /api/knowledge/entries/:eid                   -> { ok: true }
 *  POST   /api/knowledge/reset                          -> { ok: true }   (removes every entry)
 *
 *  GET    /api/events?profile=<id>                      -> text/event-stream of ServerEvent (see events.ts);
 *                                                          story events only for that profile
 *
 * Errors: non-2xx with body ApiError.
 *
 * Security (local-only server, no accounts): requests must carry a localhost Host header, a
 * same-origin Origin header when present, and every non-GET/HEAD request must send
 * `x-codesplainer: 1` (blocks cross-site form posts / CSRF). Downloads are fetched with that header
 * and saved client-side as blobs.
 */
export const CLIENT_HEADER = 'x-codesplainer';
export const CLIENT_HEADER_VALUE = '1';
/** Default port of the local server. */
export const DEFAULT_PORT = 4777;
import { z } from 'zod';
import { ATTACHMENT_LIMITS, askImageSchema } from './attachments';
import { graphOriginSchema, type Conversation, type GraphEntry } from './conversation';
import { DETAIL_LEVELS } from './kinds';
import { levelSchema } from './knowledge';
import { profileNameSchema, type UserProfile } from './profiles';
import { effortSchema, providerIdSchema, type ProviderInfo } from './providers';
import { quizAnswerSchema } from './quiz';
import {
  CHAPTER_VARIANTS,
  STORY_KINDS,
  languageNameSchema,
  storyRunOptionsSchema,
  type StorySummary,
} from './story';
import { STORY_LIMITS } from './story-limits';
import type { Workspace } from './workspace';

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export interface HealthResponse {
  ok: true;
  name: string;
  version: string;
  dataDir: string;
  pid: number;
  /** process.platform of the server ("linux", "darwin", "win32"). */
  platform: string;
  homeDir: string;
  /** A native "choose folder" dialog is available (desktop app, or zenity/kdialog/osascript/powershell). */
  nativePicker: boolean;
  /** Folders passed on the command line resolved to this workspace (open it on first load). */
  startupWorkspaceId?: string;
}

export interface RawOutputResponse {
  /** Last raw agent answer saved for this diagram (only kept for failed/repaired runs). */
  text: string | null;
}

export interface ProviderTestResponse {
  ok: boolean;
  provider: ProviderInfo['id'];
  durationMs: number;
  message: string;
  output?: string;
}

export const fsCheckBodySchema = z.object({
  paths: z.array(z.string().min(1)).min(1).max(50),
});
export type FsCheckBody = z.infer<typeof fsCheckBodySchema>;
export interface FsCheckResponse {
  results: Record<
    string,
    { exists: boolean; isDir: boolean; readable: boolean; realPath?: string }
  >;
}

export const createWorkspaceBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  folders: z.array(z.string().min(1)).min(1).max(20),
});
export type CreateWorkspaceBody = z.infer<typeof createWorkspaceBodySchema>;

export const updateWorkspaceBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  folders: z.array(z.string().min(1)).min(1).max(20).optional(),
});
export type UpdateWorkspaceBody = z.infer<typeof updateWorkspaceBodySchema>;

export const openInEditorBodySchema = z.object({
  folder: z.string().min(1),
  path: z.string(),
  line: z.number().int().positive().optional(),
});
export type OpenInEditorBody = z.infer<typeof openInEditorBodySchema>;

export const createConversationBodySchema = z.object({
  workspaceId: z.string().min(1),
  title: z.string().trim().min(1).max(200).optional(),
});
export type CreateConversationBody = z.infer<typeof createConversationBodySchema>;

export const updateConversationBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});
export type UpdateConversationBody = z.infer<typeof updateConversationBodySchema>;

/**
 * Ask a question / expand a node. For `expand` the question may be empty (the server fills in
 * "Expand: <label>"); `nodeLabel` in the origin may be empty (the server fills it from the parent).
 */
export const askBodySchema = z.object({
  question: z.string().trim().max(4000).default(''),
  origin: graphOriginSchema,
  /** The asker's answer to "Answer in Czech?" for an ambiguous question (a language name). */
  answerLanguage: languageNameSchema.optional(),
  provider: providerIdSchema.optional(),
  model: z.string().optional(),
  detail: z.enum(DETAIL_LEVELS).optional(),
  /** Reasoning effort for this run ('' or absent = the provider setting). */
  effort: effortSchema.optional(),
  /** Fast tier for this run (absent = the provider setting). */
  fast: z.boolean().optional(),
  /** Images attached to the question (see attachments.ts; questions and follow-ups). */
  images: z.array(askImageSchema).max(ATTACHMENT_LIMITS.maxImages).optional(),
});
export type AskBody = z.input<typeof askBodySchema>;

export const retryBodySchema = z.object({
  provider: providerIdSchema.optional(),
  model: z.string().optional(),
  detail: z.enum(DETAIL_LEVELS).optional(),
  effort: effortSchema.optional(),
  fast: z.boolean().optional(),
  /** Do not fork the parent's agent session (fresh exploration). */
  fresh: z.boolean().optional(),
});
export type RetryBody = z.infer<typeof retryBodySchema>;

export const updateGraphBodySchema = z.object({
  /** Rename the diagram (sets spec.title). */
  title: z.string().trim().min(1).max(200).optional(),
  note: z.string().max(10_000).optional(),
  starred: z.boolean().optional(),
});
export type UpdateGraphBody = z.infer<typeof updateGraphBodySchema>;

export const importBodySchema = z.object({
  /** A ConversationExport or WorkspaceBundle (see exchange.ts). */
  data: z.unknown(),
  /** Import into this workspace. When omitted a workspace is created from the export's folders. */
  workspaceId: z.string().optional(),
  /** Map exported folder aliases to local absolute paths (used when creating a workspace). */
  folderMap: z.record(z.string(), z.string()).optional(),
  workspaceName: z.string().trim().min(1).max(120).optional(),
});
export type ImportBody = z.infer<typeof importBodySchema>;

export interface ImportResponse {
  /** null only for a general story file (no workspace involved). */
  workspace: Workspace | null;
  conversations: Conversation[];
  stories: StorySummary[];
}

export interface AskResponse {
  graph: GraphEntry;
}

// ---- profiles ----------------------------------------------------------------------------------

export const profileBodySchema = z.object({ name: profileNameSchema });
export type ProfileBody = z.infer<typeof profileBodySchema>;

export interface ProfilesResponse {
  profiles: UserProfile[];
  lastUsedId: string;
}

// ---- stories -----------------------------------------------------------------------------------

const storyQuestion = z.string().trim().min(1).max(STORY_LIMITS.questionChars);

export const createStoryBodySchema = storyRunOptionsSchema
  .extend({
    kind: z.enum(STORY_KINDS).optional(),
    workspaceId: z.string().min(1).optional(),
    question: storyQuestion,
    /** Ask warm-up questions first (calibration rounds); false starts the outline directly. */
    calibrate: z.boolean().default(true),
  })
  .superRefine((b, ctx) => {
    const kind = b.kind ?? (b.workspaceId ? 'code' : 'general');
    if (kind === 'code' && !b.workspaceId)
      ctx.addIssue({
        code: 'custom',
        path: ['workspaceId'],
        message: 'A code story needs a workspace.',
      });
    if (kind === 'general' && b.workspaceId)
      ctx.addIssue({
        code: 'custom',
        path: ['workspaceId'],
        message: "A general story doesn't belong to a workspace.",
      });
  })
  .transform((b) => ({ ...b, kind: b.kind ?? (b.workspaceId ? 'code' : 'general') }));
export type CreateStoryBody = z.input<typeof createStoryBodySchema>;

export const updateStoryBodySchema = z
  .object({
    title: z.string().trim().min(1).max(STORY_LIMITS.titleChars).optional(),
    currentChapterId: z.string().min(1).optional(),
  })
  .refine((b) => b.title !== undefined || b.currentChapterId !== undefined, {
    message: 'Nothing to change.',
  });
export type UpdateStoryBody = z.infer<typeof updateStoryBodySchema>;

export const updateChapterBodySchema = z.object({ understood: z.boolean() });
export type UpdateChapterBody = z.infer<typeof updateChapterBodySchema>;

export const storyAskBodySchema = storyRunOptionsSchema.extend({ question: storyQuestion });
export type StoryAskBody = z.infer<typeof storyAskBodySchema>;

export const regenerateBodySchema = storyRunOptionsSchema.extend({
  /** 'language': the same chapter again in the story's (changed) answer language. */
  variant: z.enum(CHAPTER_VARIANTS),
});
export type RegenerateBody = z.infer<typeof regenerateBodySchema>;

export const storyRetryBodySchema = storyRunOptionsSchema.extend({
  /** Do not fork the source session. */
  fresh: z.boolean().optional(),
  /** Outline retry: replace existing chapters (their content and progress are lost). */
  discardChapters: z.boolean().optional(),
});
export type StoryRetryBody = z.infer<typeof storyRetryBodySchema>;

// ---- calibration, assumptions, knowledge ---------------------------------------------------------

export const calibrationAnswerBodySchema = z.object({
  questionId: z.string().min(1).max(40),
  optionIds: z.array(z.string().min(1).max(40)).max(STORY_LIMITS.calibrationOptionsMax).default([]),
  /** Free-text "Other" answer (never paste secrets). */
  other: z.string().trim().max(STORY_LIMITS.otherChars).optional(),
  skipped: z.boolean().default(false),
});

/** Answers of one calibration round (story or chapter): exactly one per question. */
export const calibrationBodySchema = z.object({
  roundId: z.string().min(1),
  answers: z
    .array(calibrationAnswerBodySchema)
    .min(1)
    .max(STORY_LIMITS.calibrationQuestionsPerRound),
});
export type CalibrationBody = z.input<typeof calibrationBodySchema>;

/**
 * The story's answer language: answer the open language question (`questionId` + an option or a
 * typed name in `other`), or set it from the story header (`language`: a name, null = automatic).
 */
export const storyLanguageBodySchema = z
  .object({
    questionId: z.string().min(1).max(40).optional(),
    optionId: z.string().min(1).max(40).optional(),
    other: z.string().trim().max(80).optional(),
    language: z.string().trim().max(80).nullable().optional(),
  })
  .refine(
    (b) =>
      b.questionId !== undefined
        ? (b.optionId !== undefined) !== (b.other !== undefined) && b.language === undefined
        : b.language !== undefined && b.optionId === undefined && b.other === undefined,
    { message: 'Send an answer to the language question, or a language.' },
  );
export type StoryLanguageBody = z.infer<typeof storyLanguageBodySchema>;

/** "I don't actually know this" (default level: none). */
export const correctAssumptionBodySchema = z.object({ level: levelSchema.default('none') });
export type CorrectAssumptionBody = z.input<typeof correctAssumptionBodySchema>;

const knowledgeLabel = z
  .string()
  .trim()
  .min(1)
  .max(STORY_LIMITS.conceptLabelChars)
  .refine((s) => s.split(/\s+/).length <= STORY_LIMITS.conceptLabelWords, {
    message: `A label has at most ${STORY_LIMITS.conceptLabelWords} words.`,
  });

export const knowledgeEntryBodySchema = z.object({ label: knowledgeLabel, level: levelSchema });
export type KnowledgeEntryBody = z.infer<typeof knowledgeEntryBodySchema>;

export const knowledgePatchBodySchema = z
  .object({ level: levelSchema.optional(), confirm: z.literal(true).optional() })
  .refine((b) => b.level !== undefined || b.confirm !== undefined, {
    message: 'Nothing to change.',
  });
export type KnowledgePatchBody = z.infer<typeof knowledgePatchBodySchema>;

export const listStoriesQuerySchema = z.object({
  workspaceId: z.string().min(1).optional(),
  kind: z.enum(STORY_KINDS).optional(),
});

export interface StoriesResponse {
  stories: StorySummary[];
}

// ---- control questions ----------------------------------------------------------------------------

export const quizAnswerBodySchema = z.object({ answer: quizAnswerSchema });
export type QuizAnswerBody = z.infer<typeof quizAnswerBodySchema>;
