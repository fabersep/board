import { BoardError } from "../domain/errors.js";

/**
 * The workflow pins (Feature 06, FR-01). An ID never changes after release. The texts are
 * part of the approved spec: docs/features/06-workflow-pins/prd.md.
 */

export interface Pin {
  readonly id: string;
  /** A few words for lists. */
  readonly summary: string;
  readonly text: string;
  readonly defaultOn: boolean;
}

export const PIN_TEXT_LIMIT = 500;

export const PINS: readonly Pin[] = [
  {
    id: "start",
    summary: "read the card, move it to in_progress",
    defaultOn: true,
    text: "When the user asks you to start, continue, change or reopen work on a FaberSEP Board card: read the card and its latest checkpoint first, and check that the earlier work named in the checkpoint is really there. If that work is missing, tell the user, ask how to go on, and change no files until the answer arrives. Then move the card to in_progress before the first change, also when it is already there. If Board refuses, tell the user why. Do not start the work or go around it.",
  },
  {
    id: "pause",
    summary: "save a checkpoint when stopping halfway",
    defaultOn: true,
    text: "When you stop work on a FaberSEP Board card before everything on it is finished, also when the user asked for only a part, and it does not wait for the user's answer: save a checkpoint with what is done, checks run or skipped, what remains, the next action and where the code is. Leave the card in in_progress.",
  },
  {
    id: "finish",
    summary: "run checks, save the result, move to in_review",
    defaultOn: true,
    text: "When everything a FaberSEP Board card asks for is finished, not only a part of it: run the project's checks. If a required check fails, the work is not finished. Save a checkpoint with the result, link the pull request or other result if it has an address, then move the card to in_review. Do this before you report to the user. Follow the project's own rules on pushing and pull requests.",
  },
  {
    id: "waiting",
    summary: "put a blocking question on the card",
    defaultOn: true,
    text: "When work on a FaberSEP Board card cannot go on without the user and you are about to end your turn: save a checkpoint with the exact question as the next action, move the card to waiting_human, then ask. When the answer arrives, read the card again and move it to in_progress before you go on. Do not move the card for a quick question during active work.",
  },
  {
    id: "close",
    summary: "done only after you accept",
    defaultOn: true,
    text: "When the user accepts the result of a FaberSEP Board card, or the pull request that completes it is merged: move the card to waiting_release if it still has to be released, otherwise to done. When a card in waiting_release is released, move it to done. Never move a card to done or cancelled on your own judgment. A release does not mean that the user accepted the result.",
  },
  {
    id: "epic",
    summary: "split larger work into an epic with tasks",
    defaultOn: true,
    text: "When work needs more than one FaberSEP Board card: create an epic with the goal, limits and success criteria, create its tasks under it, and set every dependency between them in Board, not only in the text. Keep the instructions for one task on that task.",
  },
  {
    id: "new-work",
    summary: "create a card for new work",
    defaultOn: false,
    text: "When new work comes up that has no FaberSEP Board card: look for a matching card, and if there is none create one in backlog with the goal and its source. Tell the user its key. Skip this for questions and for steps of the card you are working on.",
  },
  {
    id: "card-quality",
    summary: "complete a thin card before starting",
    defaultOn: false,
    text: "Before you start a FaberSEP Board card that lacks a goal, limits or a way to check that it is done: add what the project already shows, ask the user only what you cannot decide, and update the card first.",
  },
  {
    id: "next",
    summary: "how to pick the next card",
    defaultOn: false,
    text: "When the user asks for the next task without naming a FaberSEP Board card: continue a card in in_progress first, then take one from ready, by priority and then due date. Skip cards with open dependencies. Before you move the chosen card, write to the user which card you chose and why.",
  },
  {
    id: "stale",
    summary: "point out cards nobody touched for 14 days",
    defaultOn: false,
    text: "When you list FaberSEP Board cards for the user: name the cards in in_progress, in_review or waiting_human that were not updated for 14 days, and suggest a next step for each. Do not move them without the user's word.",
  },
];

export const PIN_IDS: readonly string[] = PINS.map((pin) => pin.id);
export const DEFAULT_PIN_IDS: readonly string[] = PINS.filter((pin) => pin.defaultOn).map((pin) => pin.id);

const GROUPS = { all: PIN_IDS, default: DEFAULT_PIN_IDS, none: [] } as const;
export type PinGroup = keyof typeof GROUPS;

/** Read pin IDs and the allowed group names, separated by spaces or commas. */
export function parsePinIds(values: readonly string[], groups: readonly PinGroup[]): readonly string[] {
  const names = values.flatMap((value) => value.split(",")).map((value) => value.trim()).filter((value) => value !== "");
  const choices = `Pins: ${PIN_IDS.join(", ")}. Also accepted: ${groups.join(", ")}. Nothing was changed.`;
  if (names.length === 0) throw new BoardError({ code: "INVALID_ARGUMENT", message: `Name at least one pin. ${choices}` });
  if (names.includes("none") && names.length > 1) {
    throw new BoardError({ code: "INVALID_ARGUMENT", message: `"none" cannot be combined with other pins. ${choices}` });
  }
  const chosen = new Set<string>();
  for (const name of names) {
    const group = groups.find((entry) => entry === name);
    if (group === undefined && !PIN_IDS.includes(name)) {
      throw new BoardError({ code: "INVALID_ARGUMENT", message: `Unknown pin "${name}". ${choices}` });
    }
    for (const id of group === undefined ? [name] : GROUPS[group]) chosen.add(id);
  }
  return PIN_IDS.filter((id) => chosen.has(id));
}
