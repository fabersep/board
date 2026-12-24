import { BoardError, isBoardError } from "../../domain/errors.js";
import { isRepositoryName } from "../../domain/validation.js";
import type { GitHubHttp } from "./http.js";
import { BOARD_LABELS, hasLabel } from "./labels.js";

/** The connected repository and what must be true about it (feature 07, FR-01 and FR-02). */

export interface GRepository {
  readonly id: number;
  readonly name: string;
  readonly full_name: string;
  readonly description: string | null;
  readonly private: boolean;
  readonly visibility?: string;
  readonly has_issues: boolean;
  readonly created_at: string;
}

const MAX_LABEL_PAGES = 20;

/** Accept `owner/name` or the address of the repository page. */
export function parseRepository(raw: string): string {
  const name = raw.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/, "");
  if (!isRepositoryName(name)) {
    throw new BoardError({ code: "INVALID_ARGUMENT", message: `"${raw}" is not a GitHub repository. Use owner/name.` });
  }
  return name;
}

/** An organization-wide visible (internal) repository also reports `private`. */
export function isPrivate(repository: GRepository): boolean {
  return repository.private === true && (repository.visibility === undefined || repository.visibility === "private");
}

export async function readRepository(http: GitHubHttp, repository: string): Promise<GRepository> {
  try {
    return await http.get<GRepository>(`/repos/${repository}`);
  } catch (err: unknown) {
    if (isBoardError(err) && err.code === "NOT_FOUND") {
      throw new BoardError({
        code: "NOT_FOUND",
        message: `GitHub does not show the repository ${repository}. Either it does not exist, or the token has no access to it.`,
        cause: err,
      });
    }
    throw err;
  }
}

export async function missingLabels(http: GitHubHttp, repository: string): Promise<readonly string[]> {
  const names = (await http.all<{ name: string }>(`/repos/${repository}/labels?per_page=100`, MAX_LABEL_PAGES)).map((label) => label.name);
  return BOARD_LABELS.filter((label) => !hasLabel(names, label));
}
