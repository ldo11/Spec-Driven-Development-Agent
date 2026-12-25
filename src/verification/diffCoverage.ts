import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { assertNoSecrets } from "../security/guardrails.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";
import { type TestLintViolation, lintCoverageIgnoreComments } from "./testLinter.js";

export interface CoverageExclusionEntry {
  file: string;
  category: "generated" | "entrypoint";
  reason: string;
  approvedBy: string;
}

export interface CoverageExclusionsArtifact {
  schemaVersion: "1.0";
  exclusions: CoverageExclusionEntry[];
}

export interface IstanbulLocation {
  start: { line: number; column: number };
  end: { line: number; column: number };
}

export interface IstanbulFileCoverage {
  path: string;
  statementMap: Record<string, IstanbulLocation>;
  s: Record<string, number>;
  branchMap: Record<string, { loc: IstanbulLocation; locations?: IstanbulLocation[] }>;
  b: Record<string, number[]>;
}

export type IstanbulCoverageMap = Record<string, IstanbulFileCoverage>;

export interface DiffCoverageResult {
  passed: boolean;
  lineCoveragePct: number;
  branchCoveragePct: number;
  totalStatements: number;
  coveredStatements: number;
  totalBranches: number;
  coveredBranches: number;
  uncoveredLines: string[];
  uncoveredBranches: string[];
  ignoreViolations: TestLintViolation[];
}

export function getCoverageExclusionsPath(rootDir: string): string {
  return join(rootDir, ".spec", "coverage-exclusions.json");
}

export function loadCoverageExclusions(rootDir: string): CoverageExclusionsArtifact {
  const path = getCoverageExclusionsPath(rootDir);
  if (!existsSync(path)) {
    return { schemaVersion: "1.0", exclusions: [] };
  }
  const parsed = JSON.parse(readFileSync(path, "utf8")) as CoverageExclusionsArtifact;
  assertValidSpecArtifact("coverage-exclusions", parsed);
  return parsed;
}

export function saveCoverageExclusions(
  rootDir: string,
  artifact: CoverageExclusionsArtifact
): void {
  assertValidSpecArtifact("coverage-exclusions", artifact);
  const raw = `${JSON.stringify(artifact, null, 2)}\n`;
  assertNoSecrets(raw, ".spec/coverage-exclusions.json");
  const path = getCoverageExclusionsPath(rootDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, raw, "utf8");
}

function normalizeRelFile(rootDir: string, candidatePath: string): string {
  const normalized = candidatePath.replace(/\\/g, "/");
  const rootPosix = rootDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalized.startsWith(`${rootPosix}/`)) {
    return relative(rootDir, candidatePath).replace(/\\/g, "/");
  }
  return normalized.replace(/^\.\//, "");
}

export function verifyDiffCoverage(params: {
  rootDir: string;
  coverageMap: IstanbulCoverageMap;
  changedFiles: readonly string[] | Record<string, ReadonlySet<number>>;
  minLinePct?: number;
  minBranchPct?: number;
  exclusions?: CoverageExclusionsArtifact;
}): DiffCoverageResult {
  const minLinePct = params.minLinePct ?? 100;
  const minBranchPct = params.minBranchPct ?? 100;
  const exclusions = params.exclusions ?? loadCoverageExclusions(params.rootDir);
  const excludedSet = new Set(exclusions.exclusions.map((e) => e.file));

  const changedLineFilter: Map<string, ReadonlySet<number> | undefined> = new Map();
  if (Array.isArray(params.changedFiles)) {
    for (const f of params.changedFiles) {
      changedLineFilter.set(f.replace(/\\/g, "/"), undefined);
    }
  } else {
    for (const [f, lineSet] of Object.entries(params.changedFiles)) {
      changedLineFilter.set(f.replace(/\\/g, "/"), lineSet);
    }
  }

  const covByRel = new Map<string, IstanbulFileCoverage>();
  for (const [key, entry] of Object.entries(params.coverageMap)) {
    const rel = normalizeRelFile(params.rootDir, entry.path || key);
    covByRel.set(rel, entry);
  }

  let totalStatements = 0;
  let coveredStatements = 0;
  let totalBranches = 0;
  let coveredBranches = 0;
  const uncoveredLines: string[] = [];
  const uncoveredBranches: string[] = [];
  const ignoreViolations: TestLintViolation[] = [];

  for (const [relFile, lineSet] of changedLineFilter.entries()) {
    if (excludedSet.has(relFile)) {
      continue;
    }

    const absPath = join(params.rootDir, relFile);
    if (existsSync(absPath)) {
      ignoreViolations.push(
        ...lintCoverageIgnoreComments(relFile, readFileSync(absPath, "utf8"), excludedSet)
      );
    }

    const fileCov = covByRel.get(relFile);
    if (!fileCov) {
      totalStatements += 1;
      uncoveredLines.push(`${relFile}:1 (missing from coverage report)`);
      continue;
    }

    for (const [stmtId, loc] of Object.entries(fileCov.statementMap)) {
      const line = loc.start.line;
      if (lineSet && !lineSet.has(line)) {
        continue;
      }
      totalStatements += 1;
      const hits = fileCov.s[stmtId] ?? 0;
      if (hits > 0) {
        coveredStatements += 1;
      } else {
        uncoveredLines.push(`${relFile}:${line}`);
      }
    }

    for (const [branchId, bMeta] of Object.entries(fileCov.branchMap)) {
      const line = bMeta.loc.start.line;
      if (lineSet && !lineSet.has(line)) {
        continue;
      }
      const hitsArr = fileCov.b[branchId] ?? [];
      hitsArr.forEach((hits, armIdx) => {
        totalBranches += 1;
        if (hits > 0) {
          coveredBranches += 1;
        } else {
          uncoveredBranches.push(`${relFile}:${line}#branch${branchId}[${armIdx}]`);
        }
      });
    }
  }

  const lineCoveragePct =
    totalStatements === 0 ? 100 : Number(((coveredStatements / totalStatements) * 100).toFixed(2));
  const branchCoveragePct =
    totalBranches === 0 ? 100 : Number(((coveredBranches / totalBranches) * 100).toFixed(2));

  const passed =
    lineCoveragePct >= minLinePct &&
    branchCoveragePct >= minBranchPct &&
    uncoveredLines.length === 0 &&
    uncoveredBranches.length === 0 &&
    ignoreViolations.length === 0;

  return {
    passed,
    lineCoveragePct,
    branchCoveragePct,
    totalStatements,
    coveredStatements,
    totalBranches,
    coveredBranches,
    uncoveredLines,
    uncoveredBranches,
    ignoreViolations
  };
}
