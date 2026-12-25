import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runQualityValidate } from "../quality/qualityBridge.js";
import { assertNoSecrets } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { approveHumanGate, loadState, saveState, transitionPhase } from "../state/stateStore.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";

export interface FreezeChangeEntry {
  timestamp: string;
  summary: string;
  impactedReqIds: string[];
  previousSha256: string;
  newSha256: string;
}

export interface FreezeManifest {
  schemaVersion: "1.0";
  frozenAt: string;
  requirementsSha256: string;
  requirementIds: string[];
  approvedBy: string;
  changeHistory: FreezeChangeEntry[];
}

interface RawRequirement {
  id: string;
  description: string;
  priority: "Must" | "Should" | "Could" | "Wont";
  version: number;
  depends_on?: string[];
  change_log?: { version: number; date: string; summary: string }[];
  [key: string]: unknown;
}

export function getFreezePath(rootDir: string): string {
  return join(rootDir, ".spec", "freeze.json");
}

export function getRequirementsPath(rootDir: string): string {
  return join(rootDir, "quality", "requirements.json");
}

export function computeFileSha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function freezeRequirements(
  rootDir: string,
  options: { approvedBy?: string; note?: string; nowIso?: string } = {}
): FreezeManifest {
  const reqPath = getRequirementsPath(rootDir);
  if (!existsSync(reqPath)) {
    throw new Error("Cannot freeze requirements: missing quality/requirements.json");
  }
  const validation = runQualityValidate(rootDir, { allowOrphans: true });
  if (validation.exitCode !== 0) {
    throw new Error("Cannot freeze requirements: quality/ failed Quality-app-skill validation");
  }

  const reqDoc = JSON.parse(readFileSync(reqPath, "utf8")) as {
    requirements: RawRequirement[];
  };
  const sha = computeFileSha256(reqPath);
  const nowIso = options.nowIso ?? new Date().toISOString();
  const approvedBy = options.approvedBy ?? "human-reviewer";

  const manifest: FreezeManifest = {
    schemaVersion: "1.0",
    frozenAt: nowIso,
    requirementsSha256: sha,
    requirementIds: reqDoc.requirements.map((r) => r.id),
    approvedBy,
    changeHistory: []
  };

  assertValidSpecArtifact("freeze", manifest);
  writeFileSync(getFreezePath(rootDir), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  approveHumanGate(rootDir, "a", approvedBy, options.note ?? "Requirement freeze approved");
  transitionPhase(rootDir, 2, "COMPLETED", { actor: approvedBy });

  appendAuditEntry(rootDir, {
    actor: approvedBy,
    phase: 2,
    event: "requirements.frozen",
    summary: `Froze ${manifest.requirementIds.length} requirement(s) with SHA-256 ${sha.slice(0, 12)}`
  });

  return manifest;
}

export interface FreezeVerificationResult {
  frozen: boolean;
  ok: boolean;
  expectedSha256?: string;
  actualSha256?: string;
  detail: string;
}

export function verifyFreezeIntegrity(rootDir: string): FreezeVerificationResult {
  const freezePath = getFreezePath(rootDir);
  if (!existsSync(freezePath)) {
    return {
      frozen: false,
      ok: true,
      detail: "No requirement freeze active yet"
    };
  }
  const manifest = JSON.parse(readFileSync(freezePath, "utf8")) as FreezeManifest;
  assertValidSpecArtifact("freeze", manifest);

  const reqPath = getRequirementsPath(rootDir);
  if (!existsSync(reqPath)) {
    return {
      frozen: true,
      ok: false,
      expectedSha256: manifest.requirementsSha256,
      detail: "Frozen quality/requirements.json is missing"
    };
  }
  const actualSha = computeFileSha256(reqPath);
  if (actualSha !== manifest.requirementsSha256) {
    return {
      frozen: true,
      ok: false,
      expectedSha256: manifest.requirementsSha256,
      actualSha256: actualSha,
      detail: "Unauthorized post-freeze drift in quality/requirements.json; use 'sdd change'"
    };
  }
  return {
    frozen: true,
    ok: true,
    expectedSha256: manifest.requirementsSha256,
    actualSha256: actualSha,
    detail: `Freeze SHA-256 verified (${actualSha.slice(0, 12)})`
  };
}

export interface RequirementChangeRequest {
  reqId: string;
  summary: string;
  description?: string;
  priority?: "Must" | "Should" | "Could" | "Wont";
  date?: string;
  actor?: string;
}

export interface ChangeImpactAnalysis {
  targetReqId: string;
  newVersion: number;
  impactedReqIds: string[];
  staleTestCaseIds: string[];
  impactedComponentIds: string[];
  impactedTaskIds: string[];
  previousSha256: string;
  newSha256: string;
}

export function applyRequirementChange(
  rootDir: string,
  request: RequirementChangeRequest
): ChangeImpactAnalysis {
  const integrity = verifyFreezeIntegrity(rootDir);
  if (!integrity.frozen) {
    throw new Error("Requirements are not frozen yet; edit via Phase 2 before Gate (a) freeze.");
  }
  if (!integrity.ok) {
    throw new Error(`Cannot apply change on drifted workspace: ${integrity.detail}`);
  }

  const reqPath = getRequirementsPath(rootDir);
  const reqDoc = JSON.parse(readFileSync(reqPath, "utf8")) as {
    schema_version: string;
    project: string;
    requirements: RawRequirement[];
  };

  const target = reqDoc.requirements.find((r) => r.id === request.reqId);
  if (!target) {
    throw new Error(`Requirement '${request.reqId}' not found in quality/requirements.json`);
  }

  const previousSha256 = integrity.actualSha256!;
  const nextVersion = target.version + 1;
  const isoDate = (request.date ?? new Date().toISOString()).slice(0, 10);

  target.version = nextVersion;
  if (request.description) {
    target.description = request.description;
  }
  if (request.priority) {
    target.priority = request.priority;
  }
  target.change_log = [
    ...(target.change_log ?? []),
    {
      version: nextVersion,
      date: isoDate,
      summary: request.summary
    }
  ];

  // Compute transitive dependent requirements via depends_on
  const impactedSet = new Set<string>([request.reqId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const req of reqDoc.requirements) {
      if (!impactedSet.has(req.id) && (req.depends_on ?? []).some((d) => impactedSet.has(d))) {
        impactedSet.add(req.id);
        expanded = true;
      }
    }
  }
  const impactedReqIds = [...impactedSet].sort();

  const updatedReqJson = `${JSON.stringify(reqDoc, null, 2)}\n`;
  assertNoSecrets(updatedReqJson, "quality/requirements.json");
  writeFileSync(reqPath, updatedReqJson, "utf8");

  const validation = runQualityValidate(rootDir, { allowOrphans: true });
  if (validation.exitCode !== 0) {
    throw new Error(`Change produced invalid quality/requirements.json: ${validation.stdout}`);
  }

  const newSha256 = computeFileSha256(reqPath);

  // Identify stale test cases referencing any impacted requirement
  const tcPath = join(rootDir, "quality", "test-cases.json");
  const staleTestCaseIds: string[] = [];
  const tcDoc = JSON.parse(readFileSync(tcPath, "utf8")) as {
    test_cases: { id: string; req_ids: string[] }[];
  };
  for (const tc of tcDoc.test_cases) {
    if (tc.req_ids.some((id) => impactedSet.has(id))) {
      staleTestCaseIds.push(tc.id);
    }
  }

  // Identify impacted components and tasks in .spec/ if Phase 3 has already run
  const archPath = join(rootDir, ".spec", "architecture.json");
  const impactedComponentIds: string[] = [];
  if (existsSync(archPath)) {
    const archDoc = JSON.parse(readFileSync(archPath, "utf8")) as {
      components: { id: string; reqIds: string[] }[];
    };
    for (const comp of archDoc.components) {
      if (comp.reqIds.some((id) => impactedSet.has(id))) {
        impactedComponentIds.push(comp.id);
      }
    }
  }

  const tasksPath = join(rootDir, ".spec", "tasks.json");
  const impactedTaskIds: string[] = [];
  if (existsSync(tasksPath)) {
    const tasksDoc = JSON.parse(readFileSync(tasksPath, "utf8")) as {
      tasks: { id: string; reqIds: string[] }[];
    };
    for (const task of tasksDoc.tasks) {
      if (task.reqIds.some((id) => impactedSet.has(id))) {
        impactedTaskIds.push(task.id);
      }
    }
  }

  // Update freeze manifest with new SHA-256 and changeHistory entry
  const freezePath = getFreezePath(rootDir);
  const manifest = JSON.parse(readFileSync(freezePath, "utf8")) as FreezeManifest;
  manifest.requirementsSha256 = newSha256;
  manifest.requirementIds = reqDoc.requirements.map((r) => r.id);
  manifest.changeHistory.push({
    timestamp: new Date().toISOString(),
    summary: request.summary,
    impactedReqIds,
    previousSha256,
    newSha256
  });
  assertValidSpecArtifact("freeze", manifest);
  writeFileSync(freezePath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  // Invalidate downstream design Gate (b) if it was previously approved so design/QA re-verifies
  const state = loadState(rootDir);
  if (state.gates.b.approved) {
    state.gates.b = { approved: false };
    state.currentPhase = 3;
    saveState(rootDir, state);
  }

  appendAuditEntry(rootDir, {
    actor: request.actor ?? "product_owner",
    phase: 2,
    event: "requirements.changed",
    summary: `Changed ${request.reqId} -> v${nextVersion} (${request.summary}); impacted REQs: ${impactedReqIds.join(", ")}`
  });

  return {
    targetReqId: request.reqId,
    newVersion: nextVersion,
    impactedReqIds,
    staleTestCaseIds,
    impactedComponentIds,
    impactedTaskIds,
    previousSha256,
    newSha256
  };
}
