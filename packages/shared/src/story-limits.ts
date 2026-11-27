/**
 * Every story limit in one place. Normalisers clip or drop with warnings (agent output); the zod
 * schemas reject (imports, request bodies), so stored data is always within these limits.
 */
export const STORY_LIMITS = {
  /** Story question and follow-up questions. */
  questionChars: 4000,
  titleChars: 200,
  /** Agent-written story titles. */
  titleWords: 8,
  outlineSummaryChars: 600,
  chaptersMin: 3,
  chaptersMax: 10,
  /** 10 from the outline + up to 2 inserted prerequisite chapters. */
  chaptersTotal: 12,
  chapterTitleWords: 8,
  chapterTitleChars: 120,
  goalWords: 25,
  whyWords: 25,
  goalChars: 300,
  blocksPerChapter: 10,
  blocksPerAnswer: 6,
  blocksPerCatchUp: 4,
  proseChars: 1500,
  proseTotalChapter: 5000,
  proseTotalAnswer: 3000,
  diagramsPerChapter: 2,
  diagramsPerAnswer: 1,
  codeBlocksPerChapter: 4,
  codeRangeLines: 80,
  snippetsPerChapter: 3,
  snippetLines: 60,
  snippetChars: 4000,
  /** html + playground blocks together. */
  htmlPerChapter: 2,
  htmlPerAnswer: 1,
  htmlBytes: 65_536,
  htmlHeightMin: 80,
  htmlHeightMax: 900,
  htmlHeightDefault: 320,
  htmlTitleChars: 70,
  instructionsChars: 200,
  captionChars: 200,
  symbolChars: 120,
  summaryChars: 300,
  keyPoints: 3,
  keyPointWords: 20,
  keyPointChars: 200,
  followUpsPerChapter: 50,
  /** Q&As of the chapter thread quoted in follow-up prompts. */
  threadItems: 6,
  assumes: 15,
  explains: 15,
  conceptKeyChars: 60,
  conceptLabelChars: 60,
  conceptLabelWords: 6,
  calibrationQuestionsPerRound: 5,
  calibrationRounds: 3,
  calibrationQuestionsTotal: 12,
  midStoryQuestions: 3,
  calibrationQuestionChars: 160,
  calibrationOptionChars: 60,
  calibrationOptionsMin: 2,
  calibrationOptionsMax: 6,
  calibrationWhyChars: 100,
  otherChars: 500,
  assumptionCatchUpsPerChapter: 5,
  quizCatchUpsPerChapter: 5,
  catchUpsPerChapter: 10,
  quizzesPerChapter: 5,
  questionsPerQuiz: 4,
  attemptsPerQuestion: 3,
  widgetValueBytes: 4096,
  freeTextChars: 2000,
  misconceptionChars: 200,
  profileEntries: 1000,
  evidencePerEntry: 10,
  digestEntries: 150,
} as const;

/** UTF-8 byte length (works in Node and browsers). */
export function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}
