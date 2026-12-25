import { CODE_AVAILABILITY_NOTE, parseStoredCheckpoint } from "../domain/checkpoint.js";
import type { CardComment, CardHandoff, CheckpointContent, CheckpointRecord } from "../domain/types.js";

/** Checkpoints of remote providers: ordinary comments that start with a reserved marker (FR-10). */

export const CHECKPOINT_COMMENT_MARKER = "faber-board:checkpoint";

/** A native comment, with its agent signature already split from the text. */
export interface StoredComment {
  readonly id: string;
  readonly author: string;
  readonly createdAt: string;
  readonly signature: string | null;
  readonly text: string;
}

export function checkpointText(content: CheckpointContent): string {
  return `${CHECKPOINT_COMMENT_MARKER}\n${JSON.stringify(content)}`;
}

export function toCardComment(cardKey: string, { text, ...comment }: StoredComment): CardComment {
  const isCheckpoint = text.startsWith(CHECKPOINT_COMMENT_MARKER);
  return {
    ...comment,
    cardKey,
    kind: isCheckpoint ? "checkpoint" : "comment",
    body: isCheckpoint ? "Checkpoint (structured handoff)" : text,
  };
}

/** Valid checkpoints in the order of the comments; damaged ones are only counted. */
export function buildHandoff(cardKey: string, comments: readonly StoredComment[]): CardHandoff {
  const history: CheckpointRecord[] = [];
  let invalidCount = 0;
  for (const { text, ...comment } of comments) {
    if (!text.startsWith(CHECKPOINT_COMMENT_MARKER)) continue;
    const content = parseStoredCheckpoint(text.slice(CHECKPOINT_COMMENT_MARKER.length).trim());
    if (content === null) {
      invalidCount += 1;
      continue;
    }
    history.push({ ...content, ...comment, cardKey });
  }
  return { latest: history[history.length - 1] ?? null, history, invalidCount, note: CODE_AVAILABILITY_NOTE };
}
