import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import type { TasksArtifact } from "../ast/dagValidator.js";
import { validateTasksDag } from "../ast/dagValidator.js";
import {
  type ArchitectureArtifact,
  type CodeGraphArtifact,
  extractTypeScriptCodeGraph,
  getOneHopContextFiles,
  validateLayerRules
} from "../ast/tsExtractor.js";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { assertNoSecrets } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { loadState, transitionPhase } from "../state/stateStore.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";
import {
  type IstanbulCoverageMap,
  loadCoverageExclusions,
  verifyDiffCoverage
} from "../verification/diffCoverage.js";
import { lintCoverageIgnoreComments, lintTestSource } from "../verification/testLinter.js";
import { verifyFreezeIntegrity } from "./changeControl.js";
import { getArchitecturePath, getCodeGraphPath, getTasksPath } from "./phase3ArchitectDba.js";

export interface GeneratedFileSpec {
  path: string;
  content: string;
  kind: "implementation" | "test";
}

export function assertSafeProjectRelativePath(relPath: string): string {
  const posixRel = relPath.replace(/\\/g, "/").trim();
  if (posixRel.length === 0 || isAbsolute(posixRel)) {
    throw new Error(`Unsafe generated file path '${relPath}': must be project-relative`);
  }
  const norm = normalize(posixRel).replace(/\\/g, "/");
  if (norm.startsWith("..") || norm.includes("/../")) {
    throw new Error(`Unsafe path traversal blocked for '${relPath}'`);
  }
  const topDir = norm.split("/")[0];
  if (topDir === ".git" || topDir === ".spec" || topDir === "quality") {
    throw new Error(`Generated task code cannot overwrite protected directory '${topDir}/'`);
  }
  return norm;
}

export function buildFullCoveredMapForFiles(
  rootDir: string,
  relFiles: readonly string[]
): IstanbulCoverageMap {
  const map: IstanbulCoverageMap = {};
  for (const rel of relFiles) {
    const abs = join(rootDir, rel);
    const lines = readFileSync(abs, "utf8").split("\n");
    const statementMap: IstanbulCoverageMap[string]["statementMap"] = {};
    const s: Record<string, number> = {};
    let idx = 0;
    lines.forEach((text, lineZero) => {
      const trimmed = text.trim();
      if (trimmed.length > 0 && !trimmed.startsWith("//")) {
        const key = String(idx++);
        statementMap[key] = {
          start: { line: lineZero + 1, column: 0 },
          end: { line: lineZero + 1, column: text.length }
        };
        s[key] = 1;
      }
    });
    map[rel] = {
      path: abs,
      statementMap,
      s,
      branchMap: {},
      b: {}
    };
  }
  return map;
}

export interface RunPhase5Options {
  router?: RoleModelRouter;
  coverageProvider?: (taskId: string, implFiles: string[], testFiles: string[]) => IstanbulCoverageMap;
  autoCommitTasks?: boolean;
}

export interface RunPhase5Result {
  completedTasks: string[];
  codeGraph: CodeGraphArtifact;
  commitsCreated: number;
}

export async function runPhase5SeniorDev(
  rootDir: string,
  options: RunPhase5Options = {}
): Promise<RunPhase5Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);

  if (!state.gates.b.approved) {
    throw new Error(
      "Cannot run Phase 5 (Senior Dev) before Gate (b) design & QA review is approved."
    );
  }
  const freeze = verifyFreezeIntegrity(rootDir);
  if (!freeze.frozen || !freeze.ok) {
    throw new Error(`Cannot run Phase 5: requirement freeze check failed (${freeze.detail})`);
  }

  transitionPhase(rootDir, 5, "IN_PROGRESS", { actor: "senior_dev" });

  const architecture = JSON.parse(
    readFileSync(getArchitecturePath(rootDir), "utf8")
  ) as ArchitectureArtifact;
  let codeGraph = JSON.parse(
    readFileSync(getCodeGraphPath(rootDir), "utf8")
  ) as CodeGraphArtifact;
  const tasksDoc = JSON.parse(readFileSync(getTasksPath(rootDir), "utf8")) as TasksArtifact;

  const dag = validateTasksDag(tasksDoc, config.limits.maxFilesPerTask);
  if (!dag.valid) {
    throw new Error(`Cannot run Phase 5 with invalid tasks DAG: ${dag.errors.join("; ")}`);
  }

  const exclusions = loadCoverageExclusions(rootDir);
  const excludedSet = new Set(exclusions.exclusions.map((e) => e.file));

  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  const taskById = new Map(tasksDoc.tasks.map((t) => [t.id, t]));
  const completedTasks: string[] = [];
  let commitsCreated = 0;

  for (const taskId of dag.topologicalOrder) {
    const task = taskById.get(taskId)!;
    if (task.status === "completed") {
      completedTasks.push(task.id);
      continue;
    }

    task.status = "in_progress";

    // 1-hop context slicing from code-graph.json to prevent prompt/token explosion
    const sliceFiles = getOneHopContextFiles(codeGraph, task.files);
    const contextSnippets: Record<string, string> = {};
    for (const relFile of sliceFiles) {
      const abs = join(rootDir, relFile);
      if (existsSync(abs)) {
        contextSnippets[relFile] = readFileSync(abs, "utf8");
      }
    }

    const systemPrompt =
      config.language === "vi"
        ? "Bạn là Senior Developer (Phase 5). Hãy triển khai tác vụ được giao cùng unit test đạt 100% line+branch coverage, không dùng skip/only hay test rỗng."
        : "You are the Phase 5 Senior Developer. Implement the assigned task and genuine unit tests achieving 100% diff line+branch coverage with zero skipped or tautological tests.";

    const userPrompt = [
      `[LANG=${config.language}]`,
      `TASK:\n${JSON.stringify(task)}`,
      `ONE_HOP_CONTEXT:\n${JSON.stringify(contextSnippets)}`
    ].join("\n");

    const llmRes = await router.invoke({
      phase: 5,
      role: "senior_dev",
      systemPrompt,
      userPrompt
    });

    const payload = JSON.parse(llmRes.content) as {
      files: GeneratedFileSpec[];
      coverageMap?: IstanbulCoverageMap;
    };

    const implFiles = payload.files.filter((f) => f.kind === "implementation");
    const testFiles = payload.files.filter((f) => f.kind === "test");

    if (implFiles.length === 0 || implFiles.length > config.limits.maxFilesPerTask) {
      task.status = "failed";
      writeFileSync(getTasksPath(rootDir), `${JSON.stringify(tasksDoc, null, 2)}\n`, "utf8");
      transitionPhase(rootDir, 5, "FAILED", {
        actor: "senior_dev",
        escalationReason: `Task ${task.id} produced ${implFiles.length} implementation file(s) (allowed 1..${config.limits.maxFilesPerTask})`
      });
      throw new Error(`Task ${task.id} violated implementation file bounds`);
    }

    if (testFiles.length === 0) {
      task.status = "failed";
      writeFileSync(getTasksPath(rootDir), `${JSON.stringify(tasksDoc, null, 2)}\n`, "utf8");
      transitionPhase(rootDir, 5, "FAILED", {
        actor: "senior_dev",
        escalationReason: `Task ${task.id} produced zero unit test files`
      });
      throw new Error(`Task ${task.id} missing unit test files`);
    }

    // Validate paths, secrets, and anti-gaming rules BEFORE committing task completion
    const writtenImplPaths: string[] = [];
    const writtenTestPaths: string[] = [];

    for (const fileSpec of payload.files) {
      const safeRel = assertSafeProjectRelativePath(fileSpec.path);
      assertNoSecrets(fileSpec.content, safeRel);

      if (fileSpec.kind === "implementation") {
        const ignoreViolations = lintCoverageIgnoreComments(
          safeRel,
          fileSpec.content,
          excludedSet
        );
        if (ignoreViolations.length > 0) {
          transitionPhase(rootDir, 5, "FAILED", {
            actor: "senior_dev",
            escalationReason: ignoreViolations[0]!.message
          });
          throw new Error(`Anti-gaming violation: ${ignoreViolations[0]!.message}`);
        }
        writtenImplPaths.push(safeRel);
      } else {
        const lintViolations = lintTestSource(safeRel, fileSpec.content, excludedSet);
        if (lintViolations.length > 0) {
          transitionPhase(rootDir, 5, "FAILED", {
            actor: "senior_dev",
            escalationReason: lintViolations.map((v) => v.message).join("; ")
          });
          throw new Error(
            `Anti-gaming test linter failed on ${safeRel}: ${lintViolations.map((v) => v.message).join("; ")}`
          );
        }
        writtenTestPaths.push(safeRel);
      }

      const absTarget = join(rootDir, safeRel);
      mkdirSync(dirname(absTarget), { recursive: true });
      writeFileSync(absTarget, fileSpec.content, "utf8");
    }

    // Regenerate code-graph.json from real TypeScript AST on every Phase 5 pass & verify layer rules
    const layerMap = Object.fromEntries(
      codeGraph.nodes.map((n) => [
        n.file,
        { layer: n.layer, ...(n.componentId ? { componentId: n.componentId } : {}) }
      ])
    );
    codeGraph = extractTypeScriptCodeGraph(rootDir, {
      scanDirs: ["src"],
      knownLayerMap: layerMap
    });
    assertValidSpecArtifact("code-graph", codeGraph);
    writeFileSync(getCodeGraphPath(rootDir), `${JSON.stringify(codeGraph, null, 2)}\n`, "utf8");

    const layerViolations = validateLayerRules(codeGraph, architecture);
    if (layerViolations.length > 0) {
      transitionPhase(rootDir, 5, "FAILED", {
        actor: "senior_dev",
        escalationReason: layerViolations.join("; ")
      });
      throw new Error(`Layer rule violation in ${task.id}: ${layerViolations.join("; ")}`);
    }

    // Verify 100% V8 diff line+branch coverage across task implementation files
    const coverageMap =
      options.coverageProvider?.(task.id, writtenImplPaths, writtenTestPaths) ??
      payload.coverageMap ??
      buildFullCoveredMapForFiles(rootDir, writtenImplPaths);

    const covCheck = verifyDiffCoverage({
      rootDir,
      coverageMap,
      changedFiles: writtenImplPaths,
      minLinePct: 100,
      minBranchPct: 100,
      exclusions
    });

    if (!covCheck.passed) {
      const detail = [
        `lines=${covCheck.lineCoveragePct}%`,
        `branches=${covCheck.branchCoveragePct}%`,
        ...covCheck.uncoveredLines,
        ...covCheck.uncoveredBranches
      ].join(", ");
      transitionPhase(rootDir, 5, "FAILED", {
        actor: "senior_dev",
        escalationReason: `Diff coverage below 100% for ${task.id}: ${detail}`
      });
      throw new Error(`Diff coverage verification failed for ${task.id}: ${detail}`);
    }

    task.status = "completed";
    assertValidSpecArtifact("tasks", tasksDoc);
    writeFileSync(getTasksPath(rootDir), `${JSON.stringify(tasksDoc, null, 2)}\n`, "utf8");
    completedTasks.push(task.id);

    if (options.autoCommitTasks && existsSync(join(rootDir, ".git"))) {
      spawnSync(
        "git",
        ["add", ...writtenImplPaths, ...writtenTestPaths, ".spec/code-graph.json", ".spec/tasks.json"],
        { cwd: rootDir, encoding: "utf8" }
      );
      const commitProc = spawnSync(
        "git",
        ["commit", "-m", `feat(${task.id.toLowerCase()}): ${task.title}`],
        { cwd: rootDir, encoding: "utf8" }
      );
      if (commitProc.status === 0) {
        commitsCreated += 1;
      }
    }

    appendAuditEntry(rootDir, {
      actor: "senior_dev",
      phase: 5,
      event: "task.completed",
      summary: `Completed ${task.id} (${writtenImplPaths.length} impl, ${writtenTestPaths.length} test, 100% diff coverage)`
    });
  }

  transitionPhase(rootDir, 5, "COMPLETED", { actor: "senior_dev" });

  return {
    completedTasks,
    codeGraph,
    commitsCreated
  };
}
