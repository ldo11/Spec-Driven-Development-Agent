import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { t } from "./i18n.js";
import { applyRequirementChange, freezeRequirements } from "./phases/changeControl.js";
import { runPhase1Intake } from "./phases/phase1Intake.js";
import { runPhase2ProductOwner } from "./phases/phase2Po.js";
import { runPhase3ArchitectDba } from "./phases/phase3ArchitectDba.js";
import {
  approveDesignGateB,
  getQaReviewPath,
  runPhase4QaReview
} from "./phases/phase4QaReview.js";
import { runPhase5SeniorDev } from "./phases/phase5SeniorDev.js";
import { runPhase6QaAutomation } from "./phases/phase6QaAutomation.js";
import {
  approveMergeGateC,
  getReleaseReportPath,
  runPhase7ReleaseManager
} from "./phases/phase7ReleaseManager.js";
import { approveProdGateD, runPhase8QaE2e } from "./phases/phase8QaE2e.js";
import { runTeamBookmarkVaultDemo } from "./demo/dogfood.js";
import { runLiveProviderSmokeEval, runOfflineEvalSuite } from "./eval/harness.js";
import { existsSync } from "node:fs";
import {
  checkUpstreamSync,
  resolveQualitySkillLayout,
  verifyVendorIntegrity
} from "./quality/qualityBridge.js";
import {
  ALL_GATES,
  ALL_PHASES,
  approveHumanGate,
  initWorkspace,
  loadState,
  runDoctor
} from "./state/stateStore.js";
import type {
  HumanGateId,
  PrStrategy,
  ProviderName,
  SupportedLanguage
} from "./types.js";

export const SDD_VERSION = "1.0.0";

export interface CliIo {
  stdout: (msg: string) => void;
  stderr: (msg: string) => void;
  cwd?: string;
}

interface ParsedFlags {
  positional: string[];
  flags: Record<string, string>;
}

function parseArgv(argv: readonly string[]): ParsedFlags {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  let i = 0;
  while (i < argv.length) {
    const token = argv[i]!;
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 2;
      } else {
        flags[key] = "true";
        i += 1;
      }
    } else {
      positional.push(token);
      i += 1;
    }
  }
  return { positional, flags };
}

function resolveLang(flagVal: string | undefined, rootDir: string): SupportedLanguage {
  if (flagVal === "vi" || flagVal === "en") {
    return flagVal;
  }
  try {
    return loadConfig(rootDir).language;
  } catch {
    return "en";
  }
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const { positional, flags } = parseArgv(argv);
  const rootDir = resolve(io.cwd ?? process.cwd(), flags.root ?? ".");

  if (flags.version === "true" || positional[0] === "version") {
    io.stdout(`sdd v${SDD_VERSION}`);
    return 0;
  }

  const lang = resolveLang(flags.lang, rootDir);
  const command = positional[0] ?? "help";

  if (command === "help" || flags.help === "true") {
    io.stdout(t(lang, "helpText"));
    return 0;
  }

  try {
    if (command === "init") {
      const prStrategy = flags["pr-strategy"] as PrStrategy | undefined;
      const defaultProvider = flags.provider as ProviderName | undefined;
      const result = initWorkspace(rootDir, {
        ...(flags.project ? { project: flags.project } : {}),
        language: lang,
        ...(prStrategy ? { prStrategy } : {}),
        ...(defaultProvider ? { defaultProvider } : {})
      });
      const msgKey = result.created ? "initSuccess" : "alreadyInit";
      io.stdout(`${t(lang, msgKey)}: ${result.config.project} (${rootDir})`);
      return 0;
    }

    if (command === "status") {
      const state = loadState(rootDir);
      const config = loadConfig(rootDir);
      const lines: string[] = [
        `${t(lang, "statusHeader")}: ${state.project}`,
        `Status: ${state.runStatus} | Phase: ${state.currentPhase}/8 | PR Strategy: ${config.prStrategy}`
      ];
      for (const p of ALL_PHASES) {
        const rec = state.phases[p];
        lines.push(`  [Phase ${p}] ${rec.status} - ${rec.name} (attempts=${rec.attempts})`);
      }
      const gateSummary = ALL_GATES.map(
        (g) => `${g}:${state.gates[g].approved ? "APPROVED" : "PENDING"}`
      ).join(" ");
      lines.push(`Gates: ${gateSummary}`);
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (command === "doctor") {
      const report = runDoctor(rootDir);
      io.stdout(t(lang, report.ok ? "doctorPass" : "doctorFail"));
      for (const check of report.checks) {
        io.stdout(`  [${check.passed ? "PASS" : "FAIL"}] ${check.name}: ${check.detail}`);
      }
      return report.ok ? 0 : 1;
    }

    if (command === "gate" && positional[1] === "approve") {
      const gateId = positional[2] as HumanGateId | undefined;
      if (!gateId || !ALL_GATES.includes(gateId)) {
        io.stderr("Expected gate identifier: a, b, c, or d");
        return 1;
      }
      if (gateId === "b" && existsSync(getQaReviewPath(rootDir))) {
        approveDesignGateB(rootDir, {
          ...(flags.by ? { approvedBy: flags.by } : {}),
          ...(flags.note ? { note: flags.note } : {})
        });
      } else if (gateId === "c" && existsSync(getReleaseReportPath(rootDir))) {
        approveMergeGateC(rootDir, {
          ...(flags.by ? { approvedBy: flags.by } : {}),
          ...(flags.note ? { note: flags.note } : {})
        });
      } else if (gateId === "d" && existsSync(getReleaseReportPath(rootDir))) {
        approveProdGateD(rootDir, {
          ...(flags.by ? { approvedBy: flags.by } : {}),
          ...(flags.note ? { note: flags.note } : {})
        });
      } else {
        approveHumanGate(rootDir, gateId, flags.by ?? "human-reviewer", flags.note);
      }
      io.stdout(`${t(lang, "gateApproved")}: (${gateId})`);
      return 0;
    }

    if (command === "vendor" && positional[1] === "check") {
      const layout = resolveQualitySkillLayout(rootDir);
      const integrity = verifyVendorIntegrity();
      io.stdout(
        `Quality-app-skill source=${layout.source} integrity=${integrity.ok ? "PASS" : "FAIL"} (${integrity.manifest?.ref ?? "unknown"})`
      );
      if (!integrity.ok) {
        for (const issue of integrity.issues) {
          io.stderr(`  - ${issue}`);
        }
        return 1;
      }
      if (flags.remote === "true") {
        const sync = await checkUpstreamSync();
        io.stdout(
          `Upstream sync=${sync.inSync ? "IN_SYNC" : "DRIFT_OR_ERROR"} pinned=${sync.pinnedCommit.slice(0, 7)}`
        );
        return sync.inSync ? 0 : 1;
      }
      return 0;
    }

    if (command === "intake") {
      const answers: Record<string, string> = {};
      if (flags.answers) {
        const parsedAns = JSON.parse(flags.answers) as Record<string, string>;
        Object.assign(answers, parsedAns);
      }
      const res = await runPhase1Intake(rootDir, {
        ...(flags.idea ? { idea: flags.idea } : {}),
        ...(Object.keys(answers).length > 0 ? { answers } : {})
      });
      io.stdout(
        res.completed
          ? `Phase 1 (Intake) COMPLETED: ${res.artifact.useCases.length} use case(s)`
          : `Phase 1 (Intake) WAITING_FOR_HUMAN: ${res.artifact.ambiguities.filter((a) => !a.resolved).length} ambiguity(ies)`
      );
      return 0;
    }

    if (command === "po") {
      const res = await runPhase2ProductOwner(rootDir);
      io.stdout(
        `Phase 2 (Product Owner) generated ${res.requirementCount} requirement(s); awaiting Gate (a) freeze`
      );
      return 0;
    }

    if (command === "freeze") {
      const manifest = freezeRequirements(rootDir, {
        ...(flags.by ? { approvedBy: flags.by } : {}),
        ...(flags.note ? { note: flags.note } : {})
      });
      io.stdout(
        `Gate (a) frozen: ${manifest.requirementIds.length} requirement(s) @ ${manifest.requirementsSha256.slice(0, 12)}`
      );
      return 0;
    }

    if (command === "change") {
      if (!flags.req || !flags.summary) {
        io.stderr("Usage: sdd change --req <REQ-ID> --summary <text> [--description <text>]");
        return 1;
      }
      const impact = applyRequirementChange(rootDir, {
        reqId: flags.req,
        summary: flags.summary,
        ...(flags.description ? { description: flags.description } : {}),
        ...(flags.by ? { actor: flags.by } : {})
      });
      io.stdout(
        `Updated ${impact.targetReqId} -> v${impact.newVersion}; impacted REQs: ${impact.impactedReqIds.join(", ")}`
      );
      return 0;
    }

    if (command === "design") {
      const res = await runPhase3ArchitectDba(rootDir, {
        ...(flags["allow-destructive-migration"] === "true"
          ? { allowDestructiveMigration: true }
          : {}),
        ...(flags["confirm-backup"] === "true" ? { manualBackupConfirmed: true } : {})
      });
      io.stdout(
        `Phase 3 (Architect & DBA) COMPLETED: ${res.architecture.components.length} component(s), ${res.tasks.tasks.length} task(s)`
      );
      return 0;
    }

    if (command === "qa-review") {
      const res = await runPhase4QaReview(rootDir);
      io.stdout(
        `Phase 4 (Senior QA Review) verdict=${res.review.verdict} (${res.testCaseCount} test case(s))`
      );
      return res.approved ? 0 : 1;
    }

    if (command === "implement") {
      const res = await runPhase5SeniorDev(rootDir, {
        autoCommitTasks: flags.commit === "true"
      });
      io.stdout(
        `Phase 5 (Senior Dev) COMPLETED: ${res.completedTasks.length} task(s), ${res.codeGraph.nodes.length} AST node(s)`
      );
      return 0;
    }

    if (command === "qa-auto") {
      const res = await runPhase6QaAutomation(rootDir);
      io.stdout(
        res.completed
          ? `Phase 6 (QA Automation) COMPLETED in ${res.cyclesUsed} cycle(s): ${res.matrixPath}`
          : `Phase 6 (QA Automation) WAITING_FOR_HUMAN after ${res.cyclesUsed} cycle(s): ${res.failureReason}`
      );
      return res.completed ? 0 : 1;
    }

    if (command === "release") {
      const res = await runPhase7ReleaseManager(rootDir, {
        ...(flags["staging-url"] ? { stagingUrl: flags["staging-url"] } : {})
      });
      io.stdout(
        res.waitingForGateC
          ? `Phase 7 (Release Manager) CI green (${res.report.pullRequests.length} PR(s)); awaiting Gate (c)`
          : `Phase 7 (Release Manager) WAITING_FOR_HUMAN (CI blocked after ${res.report.ciFixAttempts} fix(es))`
      );
      return res.waitingForGateC ? 0 : 1;
    }

    if (command === "e2e") {
      const res = await runPhase8QaE2e(rootDir);
      io.stdout(
        res.e2ePassed
          ? `Phase 8 (QA Deployed E2E) PASSED against ${res.report.stagingUrl}; awaiting Gate (d)`
          : `Phase 8 (QA Deployed E2E) WAITING_FOR_HUMAN after ${res.cyclesUsed} cycle(s): ${res.failureReason}`
      );
      return res.e2ePassed ? 0 : 1;
    }

    if (command === "demo") {
      const outDir = resolve(rootDir, flags.out ?? "examples/team-bookmark-vault-run");
      const demoRes = await runTeamBookmarkVaultDemo(outDir, {
        language: lang,
        ...(flags["pr-strategy"]
          ? { prStrategy: flags["pr-strategy"] as PrStrategy }
          : {})
      });
      io.stdout(
        `Demo '${demoRes.project}' (${demoRes.language}) ${demoRes.finalState.runStatus} at ${demoRes.rootDir} (REQs=${demoRes.requirementCount}, Tasks=${demoRes.completedTasks.length}, TCs=${demoRes.testCaseCount}, Doctor=${demoRes.doctorOk ? "PASS" : "FAIL"})`
      );
      return demoRes.doctorOk ? 0 : 1;
    }

    if (command === "eval") {
      if (flags.smoke === "true") {
        const smoke = await runLiveProviderSmokeEval({
          ...(flags.provider
            ? { provider: flags.provider as Exclude<ProviderName, "mock"> }
            : {}),
          ...(flags.model ? { model: flags.model } : {})
        });
        io.stdout(smoke.detail);
        return smoke.passed ? 0 : 1;
      }
      const report = await runOfflineEvalSuite();
      io.stdout(`Offline Eval Suite: ${report.passedCount}/${report.total} passed`);
      for (const sc of report.scenarios) {
        io.stdout(`  [${sc.passed ? "PASS" : "FAIL"}] ${sc.id}: ${sc.detail}`);
      }
      return report.ok ? 0 : 1;
    }

    io.stderr(`${t(lang, "unknownCommand")}: ${command}`);
    return 1;
  } catch (err) {
    io.stderr(`Error: ${(err as Error).message}`);
    return 1;
  }
}
