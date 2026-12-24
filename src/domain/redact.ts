/**
 * Secret redaction utilities (SEC-05, AC-102).
 * Ensures credentials, tokens, and authorization headers never appear in diagnostics,
 * errors, previews, or audit records.
 */

const REDACTED = "[REDACTED]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /(Basic\s+)[A-Za-z0-9+/=]{6,}/gi,
  /\b(tk_[A-Za-z0-9_-]{6,})\b/g,
  /\b(gh[pousr]_[A-Za-z0-9]{10,})\b/g,
  /\b(github_pat_[A-Za-z0-9_]{10,})\b/g,
  /\b(glpat-[A-Za-z0-9_-]{10,})\b/g,
  /\b(sk-[A-Za-z0-9_-]{10,})\b/g,
  /((?:token|api[_-]?key|password|passwd|secret|authorization)\s*[:=]\s*["']?)([^\s"',;}{]+)(["']?)/gi,
];

/**
 * Redact known secret patterns and any explicit secret values from a string.
 */
export function redactText(input: string, knownSecrets: readonly string[] = []): string {
  let result = input;

  for (const secret of knownSecrets) {
    if (secret.length > 0) {
      result = result.split(secret).join(REDACTED);
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, (...args: unknown[]) => {
      // Patterns with prefix capture group (e.g. "Bearer " or "token=") keep the prefix
      if (args.length >= 5 && typeof args[1] === "string" && typeof args[3] === "string") {
        // 3-group pattern: prefix, secret, closing quote
        return `${args[1]}${REDACTED}${args[3]}`;
      }
      if (args.length >= 4 && typeof args[1] === "string") {
        const prefix = args[1];
        if (prefix.endsWith(" ") || prefix.endsWith("=") || prefix.endsWith(":")) {
          return `${prefix}${REDACTED}`;
        }
      }
      return REDACTED;
    });
  }

  return result;
}

/**
 * Collect non-empty credential strings from environment variables matching secret naming.
 */
export function collectEnvSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (value == null || value.length < 4) {
      continue;
    }
    if (/(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|CREDENTIAL)/i.test(key)) {
      secrets.push(value);
    }
  }
  return secrets;
}
