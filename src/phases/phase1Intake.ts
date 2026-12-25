import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { assertNoSecrets, scanUntrustedInput } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { transitionPhase } from "../state/stateStore.js";
import type { SupportedLanguage } from "../types.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";

export interface IntakeUseCase {
  id: string;
  actor: string;
  goal: string;
  outcome: string;
}

export interface IntakeAmbiguity {
  id: string;
  topic: string;
  question: string;
  resolved: boolean;
  answer?: string;
}

export interface IntakeArtifact {
  schemaVersion: "1.0";
  project: string;
  idea: string;
  language: SupportedLanguage;
  clarificationRound: number;
  useCases: IntakeUseCase[];
  ambiguities: IntakeAmbiguity[];
  confirmations: string[];
}

const VAGUE_REGEX =
  /\b(?:fast|quick|etc\.?|tbd|maybe|somehow|whatever|nhanh|v\.v\.?|tùy\s*ý|chưa\s*rõ)\b/i;
const AUTH_ACTOR_REGEX =
  /\b(?:auth|authenticated|login|oauth|session|member|role|rbac|admin|user|guest|đăng\s*nhập|phân\s*quyền|thành\s*viên|quản\s*trị)\b/i;

export function getIntakePath(rootDir: string): string {
  return join(rootDir, ".spec", "intake.json");
}

export function loadIntakeArtifact(rootDir: string): IntakeArtifact {
  const path = getIntakePath(rootDir);
  if (!existsSync(path)) {
    throw new Error(`Missing Phase 1 intake artifact at ${path}`);
  }
  const parsed = JSON.parse(readFileSync(path, "utf8")) as IntakeArtifact;
  assertValidSpecArtifact("intake", parsed);
  return parsed;
}

export function detectAmbiguities(
  idea: string,
  language: SupportedLanguage = "en"
): IntakeAmbiguity[] {
  const ambiguities: IntakeAmbiguity[] = [];
  const words = idea.trim().split(/\s+/).filter(Boolean);

  if (words.length < 8) {
    ambiguities.push({
      id: `AMB-${String(ambiguities.length + 1).padStart(3, "0")}`,
      topic: language === "vi" ? "Phạm vi sản phẩm" : "Product Scope",
      question:
        language === "vi"
          ? "Mô tả ý tưởng còn quá ngắn; người dùng chính và luồng nghiệp vụ cốt lõi là gì?"
          : "The product idea is very brief; who are the primary actors and core workflows?",
      resolved: false
    });
  }

  if (VAGUE_REGEX.test(idea)) {
    ambiguities.push({
      id: `AMB-${String(ambiguities.length + 1).padStart(3, "0")}`,
      topic: language === "vi" ? "Tiêu chí định lượng" : "Measurable Criteria",
      question:
        language === "vi"
          ? "Ý tưởng có từ ngữ định tính/mơ hồ (như nhanh, v.v., TBD); ngưỡng cụ thể và phạm vi chính xác là gì?"
          : "The brief uses non-measurable qualifiers (e.g., fast/etc./TBD); what exact scope and numeric SLOs apply?",
      resolved: false
    });
  }

  if (!AUTH_ACTOR_REGEX.test(idea)) {
    ambiguities.push({
      id: `AMB-${String(ambiguities.length + 1).padStart(3, "0")}`,
      topic: language === "vi" ? "Xác thực & Phân quyền" : "Authentication & Access Control",
      question:
        language === "vi"
          ? "Ai được phép truy cập hệ thống (công khai hay cần đăng nhập/phân quyền RBAC)?"
          : "Who can access the system (public anonymous access or authenticated RBAC roles)?",
      resolved: false
    });
  }

  return ambiguities;
}

function buildIntakePrompts(project: string, sanitizedIdea: string, lang: SupportedLanguage) {
  const systemPrompt =
    lang === "vi"
      ? "Bạn là chuyên gia Tiếp nhận yêu cầu (Phase 1) nói Tiếng Việt. Hãy phân tích ý tưởng, trích xuất useCases (UC-001...), ambiguities (AMB-001...), confirmations và tự rà soát trước khi trả về JSON hợp lệ."
      : "You are the Phase 1 Intake & Clarification analyst. Extract structured useCases (UC-001...), ambiguities (AMB-001...), and confirmations, self-reviewing for gaps before returning strict JSON.";
  const userPrompt = `[LANG=${lang}]\nPROJECT_NAME: ${project}\nIDEA:\n${sanitizedIdea}`;
  return { systemPrompt, userPrompt };
}

export interface RunPhase1Options {
  idea?: string;
  answers?: Record<string, string>;
  router?: RoleModelRouter;
}

export interface RunPhase1Result {
  completed: boolean;
  waitingForHuman: boolean;
  artifact: IntakeArtifact;
}

export async function runPhase1Intake(
  rootDir: string,
  options: RunPhase1Options = {}
): Promise<RunPhase1Result> {
  const config = loadConfig(rootDir);
  const lang = config.language;
  const intakePath = getIntakePath(rootDir);
  const existing = existsSync(intakePath) ? loadIntakeArtifact(rootDir) : undefined;

  const rawIdea = options.idea ?? existing?.idea;
  if (!rawIdea || rawIdea.trim().length < 5) {
    throw new Error("Phase 1 requires a product idea (--idea) of at least 5 characters.");
  }

  transitionPhase(rootDir, 1, "IN_PROGRESS", { actor: "intake" });

  const scan = scanUntrustedInput(rawIdea);
  if (!scan.safe) {
    appendAuditEntry(rootDir, {
      actor: "intake",
      phase: 1,
      event: "security.prompt_injection_flagged",
      summary: `Flagged untrusted input patterns: ${scan.findings.join(", ")}`
    });
  }

  let artifact: IntakeArtifact;
  if (!existing || options.idea) {
    const ledger = new BudgetLedger(rootDir, config.budget);
    const router =
      options.router ??
      new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });
    const prompts = buildIntakePrompts(config.project, scan.sanitized, lang);
    const llmRes = await router.invoke({
      phase: 1,
      role: "intake",
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt
    });

    const parsed = JSON.parse(llmRes.content) as {
      useCases: IntakeUseCase[];
      ambiguities?: IntakeAmbiguity[];
      confirmations?: string[];
    };

    const deterministicAmbs = detectAmbiguities(rawIdea, lang);
    const llmAmbs = parsed.ambiguities ?? [];
    const mergedAmbs: IntakeAmbiguity[] = [...llmAmbs];
    for (const dAmb of deterministicAmbs) {
      const existsTopic = mergedAmbs.some(
        (a) => a.topic.toLowerCase() === dAmb.topic.toLowerCase()
      );
      if (!existsTopic) {
        mergedAmbs.push({
          ...dAmb,
          id: `AMB-${String(mergedAmbs.length + 1).padStart(3, "0")}`
        });
      }
    }

    artifact = {
      schemaVersion: "1.0",
      project: config.project,
      idea: scan.sanitized,
      language: lang,
      clarificationRound: existing?.clarificationRound ?? 0,
      useCases: parsed.useCases,
      ambiguities: mergedAmbs,
      confirmations: parsed.confirmations ?? []
    };
  } else {
    artifact = existing;
  }

  if (options.answers && Object.keys(options.answers).length > 0) {
    artifact.clarificationRound += 1;
    for (const amb of artifact.ambiguities) {
      const supplied = options.answers[amb.id];
      if (supplied && supplied.trim().length > 0) {
        const cleanAns = scanUntrustedInput(supplied.trim()).sanitized;
        amb.resolved = true;
        amb.answer = cleanAns;
        artifact.confirmations.push(`${amb.id} (${amb.topic}): ${cleanAns}`);
      }
    }
    appendAuditEntry(rootDir, {
      actor: "user",
      phase: 1,
      event: "intake.answers_recorded",
      summary: `Recorded clarification round ${artifact.clarificationRound} answers`
    });
  }

  assertValidSpecArtifact("intake", artifact);
  const serialized = `${JSON.stringify(artifact, null, 2)}\n`;
  assertNoSecrets(serialized, ".spec/intake.json");
  writeFileSync(intakePath, serialized, "utf8");

  const unresolved = artifact.ambiguities.filter((a) => !a.resolved);
  if (unresolved.length > 0) {
    const hitCap = artifact.clarificationRound >= config.limits.maxClarificationRounds;
    const reason = hitCap
      ? `Max clarification rounds (${config.limits.maxClarificationRounds}) reached with ${unresolved.length} unresolved ambiguity(ies)`
      : `Awaiting user clarification on ${unresolved.map((u) => u.id).join(", ")}`;
    transitionPhase(rootDir, 1, "WAITING_FOR_HUMAN", {
      actor: "intake",
      escalationReason: reason
    });
    return { completed: false, waitingForHuman: true, artifact };
  }

  transitionPhase(rootDir, 1, "COMPLETED", { actor: "intake" });
  return { completed: true, waitingForHuman: false, artifact };
}
