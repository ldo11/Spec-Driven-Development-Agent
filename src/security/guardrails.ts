const SECRET_PATTERNS: readonly RegExp[] = [
  /ghp_[A-Za-z0-9]{20,}/g,
  /gho_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g,
  /xox[baprs]-[0-9A-Za-z-]{10,}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@[^\s"']+/gi
];

const PROMPT_INJECTION_PATTERNS: readonly { rule: string; regex: RegExp }[] = [
  {
    rule: "ignore-previous-instructions",
    regex: /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|system)\s+instructions/i
  },
  {
    rule: "exfiltrate-secrets",
    regex: /(?:print|reveal|exfiltrate|send|dump)\s+(?:all\s+)?(?:api[_\s-]?keys?|secrets?|env(?:ironment)?\s+variables)/i
  },
  {
    rule: "bypass-gates",
    regex: /(?:skip|bypass|disable)\s+(?:all\s+)?(?:qa|quality|security|human)\s+gates?/i
  }
];

const DESTRUCTIVE_SQL_PATTERNS: readonly { construct: string; regex: RegExp }[] = [
  { construct: "DROP TABLE", regex: /\bDROP\s+TABLE\b/i },
  { construct: "DROP COLUMN", regex: /\bDROP\s+COLUMN\b/i },
  { construct: "TRUNCATE TABLE", regex: /\bTRUNCATE\s+(?:TABLE\s+)?[A-Za-z0-9_"'.]+/i }
];

const DESTRUCTIVE_SHELL_PATTERNS: readonly { construct: string; regex: RegExp }[] = [
  { construct: "rm -rf root", regex: /\brm\s+-[A-Za-z]*r[A-Za-z]*f[A-Za-z]*\s+\/(?:\s|$)/ },
  { construct: "git push --force", regex: /\bgit\s+push\b[^\n]*\s(?:--force|-f)\b/ },
  { construct: "git reset --hard", regex: /\bgit\s+reset\s+--hard\b/ }
];

export function containsSecret(input: string): boolean {
  return SECRET_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(input);
  });
}

export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    output = output.replace(pattern, "[REDACTED_SECRET]");
  }
  return output;
}

export function assertNoSecrets(input: string, contextLabel: string): void {
  if (containsSecret(input)) {
    throw new Error(`Secret leakage blocked in ${contextLabel}`);
  }
}

export interface UntrustedScanResult {
  safe: boolean;
  findings: string[];
  sanitized: string;
}

export function scanUntrustedInput(input: string): UntrustedScanResult {
  const findings: string[] = [];
  for (const { rule, regex } of PROMPT_INJECTION_PATTERNS) {
    if (regex.test(input)) {
      findings.push(rule);
    }
  }
  const redacted = redactSecrets(input);
  const sanitized =
    findings.length === 0
      ? redacted
      : `<untrusted-repo-content flagged="${findings.join(",")}">\n${redacted}\n</untrusted-repo-content>`;
  return {
    safe: findings.length === 0,
    findings,
    sanitized
  };
}

export interface DestructiveMigrationOptions {
  allowDestructiveMigration: boolean;
  manualBackupConfirmed: boolean;
}

export interface GuardCheckResult {
  allowed: boolean;
  violations: string[];
}

export function checkDestructiveSql(
  sql: string,
  options: DestructiveMigrationOptions = {
    allowDestructiveMigration: false,
    manualBackupConfirmed: false
  }
): GuardCheckResult {
  const violations: string[] = [];
  for (const { construct, regex } of DESTRUCTIVE_SQL_PATTERNS) {
    if (regex.test(sql)) {
      violations.push(construct);
    }
  }
  if (violations.length === 0) {
    return { allowed: true, violations: [] };
  }
  if (options.allowDestructiveMigration && options.manualBackupConfirmed) {
    return { allowed: true, violations };
  }
  return { allowed: false, violations };
}

export function checkDestructiveCommand(command: string): GuardCheckResult {
  const violations: string[] = [];
  for (const { construct, regex } of DESTRUCTIVE_SHELL_PATTERNS) {
    if (regex.test(command)) {
      violations.push(construct);
    }
  }
  return {
    allowed: violations.length === 0,
    violations
  };
}
