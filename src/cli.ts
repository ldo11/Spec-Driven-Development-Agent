import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { t } from "./i18n.js";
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

export const SDD_VERSION = "0.1.0";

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
      approveHumanGate(rootDir, gateId, flags.by ?? "human-reviewer", flags.note);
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

    io.stderr(`${t(lang, "unknownCommand")}: ${command}`);
    return 1;
  } catch (err) {
    io.stderr(`Error: ${(err as Error).message}`);
    return 1;
  }
}
