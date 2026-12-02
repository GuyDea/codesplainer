/** Messages about images attached to a question (shared by the generation service and providers). */

/** "1 attached image" / "3 attached images". */
export const attachedImages = (n: number): string =>
  n === 1 ? '1 attached image' : `${n} attached images`;

/** Warning when the chosen agent cannot read the question's images (they stay with the question). */
export function imagesNotSentWarning(agent: string, count: number): string {
  return `${agent} can't read images; the ${attachedImages(count)} ${count === 1 ? 'was' : 'were'} not sent.`;
}

/** Warning when stored images of the question are gone (e.g. deleted from the data dir). */
export function imagesMissingWarning(count: number): string {
  return `${attachedImages(count)} ${count === 1 ? 'is' : 'are'} missing and ${count === 1 ? 'was' : 'were'} not sent.`;
}
