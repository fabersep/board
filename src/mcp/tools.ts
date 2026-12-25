import type { PathResolverOptions } from "../config/paths.js";
import type { CheckpointDraft } from "../domain/checkpoint.js";
import { BoardError } from "../domain/errors.js";
import { CANONICAL_STAGES, CHECK_RESULTS, CODE_AVAILABILITIES, LINK_KINDS, type AccessMode, type CanonicalStage } from "../domain/types.js";
import {
  validateCardType,
  validateLinkKind,
  validatePositiveInt,
  validatePriority,
  validateStage,
  validateStageFilter,
} from "../domain/validation.js";
import { mcpSignature } from "../domain/signature.js";
import {
  runAddCommand,
  runCheckpointCommand,
  runCommentCommand,
  runEditCommand,
  runLinkCommand,
  runListCommand,
  runMoveCommand,
  runNeedsCommand,
  runShowCommand,
  type BaseTaskCommandOptions,
  type StartupBinding,
} from "../commands/tasks.js";

/**
 * The eight approved MCP tools (FR-04). Each one calls the same card operation as
 * its CLI command, so identity, access checks, audit entries and errors match.
 *
 * Board, caller identity and access come only from the server's startup profile.
 * Tool arguments are validated strictly and unknown fields are rejected, so no
 * argument or card content can change them (FR-05). Setup, credentials, transfers,
 * service management, provider switching and deletion are not exposed.
 */

export interface ToolContext {
  readonly profileName?: string;
  readonly access?: AccessMode;
  readonly caller?: string;
  readonly pathOptions?: PathResolverOptions;
  readonly startupBinding?: StartupBinding;
  /** Name the MCP client gave when it connected. */
  readonly clientName?: string;
}

export interface ToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: { readonly readOnlyHint: boolean; readonly destructiveHint: false; readonly idempotentHint: boolean; readonly openWorldHint: false };
}

type Args = Record<string, unknown>;

/** What each stage means, in line with docs/flows.md. Rules on when to move a card live only in pins. */
const STAGE_MEANINGS: Readonly<Record<CanonicalStage, string>> = {
  ideas: "a thought nobody has decided to do",
  backlog: "wanted, but not now",
  ready: "chosen and clear enough to start",
  in_progress: "being worked on, or stopped halfway",
  in_review: "finished, not yet accepted by the user",
  waiting_human: "cannot go on without the user",
  waiting_release: "accepted, only a release remains",
  done: "accepted, nothing remains",
  cancelled: "will not be done",
};

const STAGE = { type: "string", enum: [...CANONICAL_STAGES] };
const KEY = { type: "string", description: "Card key, for example BRD-12." };
const NULLABLE_STRING = { type: ["string", "null"] };
const STRING_LIST = { type: "array", items: { type: "string" } };
const AGENT_MODEL = {
  type: "string",
  description: "The model you are running on now, for example Opus 5.6 (not a model planned for the task). Board signs the text with it.",
};

function schema(properties: Record<string, unknown>, required: readonly string[] = []): Record<string, unknown> {
  return { type: "object", properties, required: [...required], additionalProperties: false };
}

function tool(name: string, title: string, description: string, readOnly: boolean, idempotent: boolean, inputSchema: Record<string, unknown>): ToolDefinition {
  return {
    name,
    title,
    description,
    inputSchema,
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: idempotent, openWorldHint: false },
  };
}

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  tool(
    "board_list",
    "List cards",
    "List cards on the active board as short rows; board_show returns the full card. Filter by project, stage, active state, parent, assignee, priority, label or updates since a timestamp.",
    true,
    true,
    schema({
      project: { type: "string" },
      stage: { type: "string", enum: [...CANONICAL_STAGES, "unmapped"], description: "A stage, or unmapped for cards whose column has none." },
      active: { type: "boolean", description: "Only ready, in progress, in review or waiting for a person." },
      parent: { type: "string", description: "Key of the parent card." },
      assignee: { type: "string" },
      priority: { type: "integer", minimum: 1, maximum: 5 },
      label: { type: "string" },
      updatedSince: { type: "string", description: "ISO-8601 timestamp." },
      limit: { type: "integer", minimum: 1, maximum: 200 },
      offset: { type: "integer", minimum: 0, description: "Continue a cut-off list from the returned nextOffset." },
    }),
  ),
  tool(
    "board_show",
    "Show a card",
    "Show one card by key, including dependencies, comments, links, the plan of its parent, the progress of its children and the latest checkpoint.",
    true,
    true,
    schema({ key: KEY }, ["key"]),
  ),
  tool(
    "board_add",
    "Add a card",
    "Create a task or epic. Any card of the same project can be its parent. A project and a nonblank title create a backlog task. Dependencies between cards are set with board_needs. Model and effort hints never start an agent.",
    false,
    false,
    schema(
      {
        title: { type: "string" },
        project: { type: "string" },
        description: { type: "string" },
        stage: STAGE,
        type: { type: "string", enum: ["task", "epic"] },
        priority: { type: "integer", minimum: 1, maximum: 5 },
        labels: STRING_LIST,
        startDate: NULLABLE_STRING,
        dueDate: NULLABLE_STRING,
        parent: NULLABLE_STRING,
        model: { ...NULLABLE_STRING, description: "Model planned for the task. Not your own model." },
        effort: NULLABLE_STRING,
        agentModel: AGENT_MODEL,
      },
      ["title", "agentModel"],
    ),
  ),
  tool(
    "board_edit",
    "Edit a card",
    "Edit card fields. Pass expectedVersion to reject a stale edit. Use null to clear a date, hint or parent.",
    false,
    false,
    schema(
      {
        key: KEY,
        expectedVersion: { type: "integer", minimum: 1 },
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "integer", minimum: 1, maximum: 5 },
        labels: { ...STRING_LIST, description: "Replace all labels." },
        addLabels: STRING_LIST,
        removeLabels: STRING_LIST,
        startDate: NULLABLE_STRING,
        dueDate: NULLABLE_STRING,
        parent: NULLABLE_STRING,
        model: NULLABLE_STRING,
        effort: NULLABLE_STRING,
      },
      ["key"],
    ),
  ),
  tool(
    "board_move",
    "Move a card",
    `Move a card to a stage. Stages: ${CANONICAL_STAGES.map((stage) => `${stage} (${STAGE_MEANINGS[stage]})`).join(", ")}. A move to in_progress records your identity as owner; leaving it releases ownership. Only done satisfies a dependency, and a card with an open dependency cannot be started or done.`,
    false,
    false,
    schema({ key: KEY, stage: STAGE, expectedVersion: { type: "integer", minimum: 1 } }, ["key", "stage"]),
  ),
  tool(
    "board_comment",
    "Comment or save a checkpoint",
    "Add a comment, or set checkpoint to save a structured handoff (completed work, checks, remaining work, next action and code availability). An ordinary comment cannot replace a checkpoint.",
    false,
    false,
    schema(
      {
        key: KEY,
        body: { type: "string", description: "Comment text. Not used with checkpoint." },
        agentModel: AGENT_MODEL,
        checkpoint: {
          type: "object",
          additionalProperties: false,
          required: ["completed", "checks", "remaining", "nextAction", "code"],
          properties: {
            completed: { type: "string" },
            checks: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["name", "result"],
                properties: { name: { type: "string" }, result: { type: "string", enum: [...CHECK_RESULTS] }, detail: NULLABLE_STRING },
              },
            },
            remaining: { type: "string" },
            nextAction: { type: "string" },
            code: {
              type: "object",
              additionalProperties: false,
              required: ["availability"],
              properties: {
                availability: { type: "string", enum: [...CODE_AVAILABILITIES] },
                branch: NULLABLE_STRING,
                revision: NULLABLE_STRING,
                remoteRef: NULLABLE_STRING,
              },
            },
            phase: NULLABLE_STRING,
            decisions: STRING_LIST,
            blockers: STRING_LIST,
            evidence: STRING_LIST,
          },
        },
      },
      ["key", "agentModel"],
    ),
  ),
  tool(
    "board_link",
    "Link evidence",
    "Attach a typed link (pull request, spec, issue, commit, doc, evidence or other) to a card.",
    false,
    true,
    schema({ key: KEY, url: { type: "string" }, kind: { type: "string", enum: [...LINK_KINDS] }, label: { type: "string" } }, ["key", "url", "kind"]),
  ),
  tool(
    "board_needs",
    "Add or remove a dependency",
    "Make a card depend on another card in the same project, or remove that dependency. Repeated additions do not duplicate it.",
    false,
    true,
    schema({ key: KEY, blocker: KEY, remove: { type: "boolean" } }, ["key", "blocker"]),
  ),
];

// ---- Strict argument reading ----

function invalid(message: string): BoardError {
  return new BoardError({ code: "INVALID_ARGUMENT", message });
}

function assertKnown(args: Args, toolName: string): void {
  const definition = TOOL_DEFINITIONS.find((t) => t.name === toolName);
  const allowed = Object.keys((definition?.inputSchema["properties"] as Record<string, unknown> | undefined) ?? {});
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) {
      throw invalid(`Unknown argument "${key}" for ${toolName}. Board, identity and access come from the server's startup profile.`);
    }
  }
}

function str(args: Args, name: string, required: true): string;
function str(args: Args, name: string, required?: false): string | undefined;
function str(args: Args, name: string, required = false): string | undefined {
  const value = args[name];
  if (value === undefined) {
    if (required) throw invalid(`Missing required argument "${name}".`);
    return undefined;
  }
  if (typeof value !== "string") throw invalid(`Argument "${name}" must be a string.`);
  return value;
}

function nullableStr(args: Args, name: string): string | null | undefined {
  const value = args[name];
  if (value === null) return null;
  return str(args, name);
}

function int(args: Args, name: string): number | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) throw invalid(`Argument "${name}" must be an integer.`);
  return value;
}

function bool(args: Args, name: string): boolean | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw invalid(`Argument "${name}" must be true or false.`);
  return value;
}

function strList(args: Args, name: string): string[] | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw invalid(`Argument "${name}" must be a list of strings.`);
  return value as string[];
}

function opt<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

function readCheckpoint(raw: unknown): CheckpointDraft {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalid('Argument "checkpoint" must be an object.');
  const c = raw as Args;
  const allowed = ["completed", "checks", "remaining", "nextAction", "code", "phase", "decisions", "blockers", "evidence"];
  for (const key of Object.keys(c)) {
    if (!allowed.includes(key)) throw invalid(`Unknown checkpoint field "${key}".`);
  }
  const checksRaw = c["checks"];
  if (checksRaw !== undefined && !Array.isArray(checksRaw)) throw invalid('Checkpoint "checks" must be a list.');
  const checks = (checksRaw ?? []).map((item: unknown) => {
    if (typeof item !== "object" || item === null) throw invalid("Each check must be an object with name and result.");
    const ck = item as Args;
    return { ...opt("name", str(ck, "name")), ...opt("result", str(ck, "result")), ...opt("detail", nullableStr(ck, "detail")) };
  });
  const codeRaw = c["code"];
  if (codeRaw !== undefined && (typeof codeRaw !== "object" || codeRaw === null)) throw invalid('Checkpoint "code" must be an object.');
  const code = (codeRaw ?? {}) as Args;
  return {
    ...opt("completed", str(c, "completed")),
    checks,
    ...opt("remaining", str(c, "remaining")),
    ...opt("nextAction", str(c, "nextAction")),
    code: {
      ...opt("availability", str(code, "availability")),
      ...opt("branch", nullableStr(code, "branch")),
      ...opt("revision", nullableStr(code, "revision")),
      ...opt("remoteRef", nullableStr(code, "remoteRef")),
    },
    ...opt("phase", nullableStr(c, "phase")),
    ...opt("decisions", strList(c, "decisions")),
    ...opt("blockers", strList(c, "blockers")),
    ...opt("evidence", strList(c, "evidence")),
  };
}

/** Run one tool through the shared card operations. Throws BoardError on failure. */
export async function callTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<unknown> {
  if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
    throw invalid("Tool arguments must be an object.");
  }
  const args = (rawArgs ?? {}) as Args;
  if (!TOOL_DEFINITIONS.some((t) => t.name === name)) {
    throw new BoardError({ code: "NOT_FOUND", message: `Unknown tool "${name}".` });
  }
  assertKnown(args, name);
  const base: BaseTaskCommandOptions = {
    ...opt("profileName", ctx.profileName),
    ...opt("access", ctx.access),
    ...opt("caller", ctx.caller),
    ...opt("pathOptions", ctx.pathOptions),
    ...opt("startupBinding", ctx.startupBinding),
  };
  const priority = (): number | undefined => {
    const p = int(args, "priority");
    return p === undefined ? undefined : validatePriority(p);
  };
  const version = (): number | undefined => {
    const v = int(args, "expectedVersion");
    return v === undefined ? undefined : validatePositiveInt(v, "expectedVersion");
  };
  const stage = (required: boolean) => {
    const s = required ? str(args, "stage", true) : str(args, "stage");
    return s === undefined ? undefined : validateStage(s);
  };

  const stageFilter = () => {
    const s = str(args, "stage");
    return s === undefined ? undefined : validateStageFilter(s);
  };

  const signature = (): string => mcpSignature(ctx.clientName, str(args, "agentModel", true));

  switch (name) {
    case "board_list":
      return runListCommand({
        ...base,
        ...opt("projectKey", str(args, "project")),
        ...opt("stage", stageFilter()),
        ...(bool(args, "active") === true ? { active: true } : {}),
        ...opt("parentKey", str(args, "parent")),
        ...opt("assignee", str(args, "assignee")),
        ...opt("priority", priority()),
        ...opt("label", str(args, "label")),
        ...opt("updatedSince", str(args, "updatedSince")),
        ...opt("limit", int(args, "limit")),
        ...opt("offset", int(args, "offset")),
      });
    case "board_show":
      return runShowCommand({ ...base, cardKey: str(args, "key", true) });
    case "board_add": {
      const type = str(args, "type");
      return runAddCommand({
        ...base,
        signature: signature(),
        title: str(args, "title", true),
        ...opt("projectKey", str(args, "project")),
        ...opt("description", str(args, "description")),
        ...opt("stage", stage(false)),
        ...opt("type", type === undefined ? undefined : validateCardType(type)),
        ...opt("priority", priority()),
        ...opt("labels", strList(args, "labels")),
        ...opt("startDate", nullableStr(args, "startDate")),
        ...opt("dueDate", nullableStr(args, "dueDate")),
        ...opt("parentKey", nullableStr(args, "parent")),
        ...opt("modelHint", nullableStr(args, "model")),
        ...opt("effortHint", nullableStr(args, "effort")),
      });
    }
    case "board_edit":
      return runEditCommand({
        ...base,
        cardKey: str(args, "key", true),
        ...opt("expectedVersion", version()),
        ...opt("title", str(args, "title")),
        ...opt("description", str(args, "description")),
        ...opt("priority", priority()),
        ...opt("labels", strList(args, "labels")),
        ...opt("addLabels", strList(args, "addLabels")),
        ...opt("removeLabels", strList(args, "removeLabels")),
        ...opt("startDate", nullableStr(args, "startDate")),
        ...opt("dueDate", nullableStr(args, "dueDate")),
        ...opt("parentKey", nullableStr(args, "parent")),
        ...opt("modelHint", nullableStr(args, "model")),
        ...opt("effortHint", nullableStr(args, "effort")),
      });
    case "board_move": {
      const toStage = stage(true);
      if (toStage === undefined) throw invalid('Missing required argument "stage".');
      return runMoveCommand({ ...base, cardKey: str(args, "key", true), toStage, ...opt("expectedVersion", version()) });
    }
    case "board_comment": {
      const cardKey = str(args, "key", true);
      const signed = { signature: signature() };
      if (args["checkpoint"] !== undefined) {
        if (args["body"] !== undefined) throw invalid("A checkpoint takes structured fields, not a free-text body.");
        return runCheckpointCommand({ ...base, ...signed, cardKey, draft: readCheckpoint(args["checkpoint"]) });
      }
      return runCommentCommand({ ...base, ...signed, cardKey, body: str(args, "body", true) });
    }
    case "board_link": {
      const label = str(args, "label");
      return runLinkCommand({
        ...base,
        cardKey: str(args, "key", true),
        url: str(args, "url", true),
        kind: validateLinkKind(str(args, "kind", true)),
        ...opt("label", label),
      });
    }
    case "board_needs":
      return runNeedsCommand({
        ...base,
        cardKey: str(args, "key", true),
        dependsOnKey: str(args, "blocker", true),
        action: bool(args, "remove") === true ? "remove" : "add",
      });
    default:
      throw new BoardError({ code: "NOT_FOUND", message: `Unknown tool "${name}".` });
  }
}
