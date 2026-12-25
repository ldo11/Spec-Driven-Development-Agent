import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { redactSecrets } from "../security/guardrails.js";
import type { AuditEntry } from "../types.js";

export function getAuditLogPath(rootDir: string): string {
  return join(rootDir, ".spec", "audit.jsonl");
}

export function appendAuditEntry(
  rootDir: string,
  entry: Omit<AuditEntry, "timestamp"> & { timestamp?: string }
): AuditEntry {
  const sanitizedMetadata = entry.metadata
    ? Object.fromEntries(
        Object.entries(entry.metadata).map(([k, v]) => [
          k,
          typeof v === "string" ? redactSecrets(v) : v
        ])
      )
    : undefined;

  const record: AuditEntry = {
    timestamp: entry.timestamp ?? new Date().toISOString(),
    actor: redactSecrets(entry.actor),
    ...(entry.phase !== undefined ? { phase: entry.phase } : {}),
    event: redactSecrets(entry.event),
    summary: redactSecrets(entry.summary),
    ...(sanitizedMetadata ? { metadata: sanitizedMetadata } : {})
  };

  const logPath = getAuditLogPath(rootDir);
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}

export function readAuditLog(rootDir: string): AuditEntry[] {
  const logPath = getAuditLogPath(rootDir);
  if (!existsSync(logPath)) {
    return [];
  }
  const content = readFileSync(logPath, "utf8").trim();
  if (content.length === 0) {
    return [];
  }
  return content.split("\n").map((line) => JSON.parse(line) as AuditEntry);
}
