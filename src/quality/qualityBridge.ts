import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { getPackageRootDir } from "../validation/artifactValidator.js";

export interface QualitySkillLayout {
  source: "target-repo" | "vendored";
  scriptPath: string;
  schemasDir: string;
  skillsDir: string;
}

export interface UpstreamManifest {
  repository: string;
  ref: string;
  commit: string;
  fileCount: number;
  files: Record<string, string>;
}

export interface VendorIntegrityReport {
  ok: boolean;
  manifest?: UpstreamManifest;
  issues: string[];
}

export interface UpstreamSyncReport {
  inSync: boolean;
  pinnedCommit: string;
  latestCommit?: string;
  error?: string;
}

export interface QualityCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  json?: Record<string, unknown>;
}

export function getDefaultVendorDir(): string {
  return join(getPackageRootDir(), "vendor", "quality-app-skill");
}

export function resolveQualitySkillLayout(
  targetRootDir: string,
  vendorDir = getDefaultVendorDir()
): QualitySkillLayout {
  const installedDir = join(targetRootDir, ".agents", "skills", "quality-app");
  const installedScriptsPath = join(installedDir, "scripts", "quality.py");
  if (existsSync(installedScriptsPath)) {
    return {
      source: "target-repo",
      scriptPath: installedScriptsPath,
      schemasDir: join(installedDir, "schemas"),
      skillsDir: join(targetRootDir, ".agents", "skills")
    };
  }
  const installedToolsPath = join(installedDir, "tools", "quality.py");
  if (existsSync(installedToolsPath)) {
    return {
      source: "target-repo",
      scriptPath: installedToolsPath,
      schemasDir: join(installedDir, "schemas"),
      skillsDir: join(targetRootDir, ".agents", "skills")
    };
  }
  const vendoredScript = join(vendorDir, "tools", "quality.py");
  if (!existsSync(vendoredScript)) {
    throw new Error(`Missing Quality-app-skill script at ${vendoredScript}`);
  }
  return {
    source: "vendored",
    scriptPath: vendoredScript,
    schemasDir: join(vendorDir, "schemas"),
    skillsDir: join(vendorDir, "skills")
  };
}

function listFilesRecursive(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__pycache__") {
        continue;
      }
      results.push(...listFilesRecursive(full));
    } else if (entry.isFile() && !entry.name.endsWith(".pyc")) {
      results.push(full);
    }
  }
  return results;
}

export function verifyVendorIntegrity(vendorDir = getDefaultVendorDir()): VendorIntegrityReport {
  const manifestPath = join(vendorDir, "UPSTREAM.json");
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      issues: [`Missing UPSTREAM.json in ${vendorDir}`]
    };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as UpstreamManifest;
  const issues: string[] = [];

  for (const [relPath, expectedSha] of Object.entries(manifest.files)) {
    const full = join(vendorDir, relPath);
    if (!existsSync(full)) {
      issues.push(`Missing vendored file: ${relPath}`);
      continue;
    }
    const actualSha = createHash("sha256").update(readFileSync(full)).digest("hex");
    if (actualSha !== expectedSha) {
      issues.push(`Checksum drift in vendored file: ${relPath}`);
    }
  }

  for (const full of listFilesRecursive(vendorDir)) {
    const rel = relative(vendorDir, full).replace(/\\/g, "/");
    if (rel === "UPSTREAM.json") {
      continue;
    }
    if (!(rel in manifest.files)) {
      issues.push(`Unexpected untracked file in vendor bundle: ${rel}`);
    }
  }

  return {
    ok: issues.length === 0,
    manifest,
    issues
  };
}

export async function checkUpstreamSync(options: {
  vendorDir?: string;
  branch?: string;
  fetchFn?: typeof globalThis.fetch;
} = {}): Promise<UpstreamSyncReport> {
  const vendorDir = options.vendorDir ?? getDefaultVendorDir();
  const manifestPath = join(vendorDir, "UPSTREAM.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as UpstreamManifest;
  const branch = options.branch ?? "main";
  const fetchImpl = options.fetchFn ?? globalThis.fetch;

  try {
    const res = await fetchImpl(
      `https://api.github.com/repos/${manifest.repository}/commits/${branch}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "spec-driven-development-agent"
        }
      }
    );
    if (!res.ok) {
      return {
        inSync: false,
        pinnedCommit: manifest.commit,
        error: `GitHub API HTTP ${res.status}`
      };
    }
    const body = (await res.json()) as { sha?: string };
    const latestCommit = body.sha ?? "";
    return {
      inSync: latestCommit === manifest.commit,
      pinnedCommit: manifest.commit,
      latestCommit
    };
  } catch (err) {
    return {
      inSync: false,
      pinnedCommit: manifest.commit,
      error: (err as Error).message
    };
  }
}

export function runQualityCommand(
  targetRootDir: string,
  args: readonly string[],
  options: { vendorDir?: string; pythonBin?: string } = {}
): QualityCliResult {
  const layout = resolveQualitySkillLayout(targetRootDir, options.vendorDir);
  const pythonBin = options.pythonBin ?? "python3";
  const proc = spawnSync(pythonBin, [layout.scriptPath, ...args], {
    cwd: targetRootDir,
    encoding: "utf8"
  });
  if (proc.error) {
    throw new Error(`Failed to execute ${pythonBin}: ${proc.error.message}`);
  }
  const stdout = proc.stdout.trim();
  const stderr = proc.stderr.trim();
  const exitCode = proc.status ?? 3;
  let parsedJson: Record<string, unknown> | undefined;
  if (args.includes("json") && stdout.startsWith("{")) {
    parsedJson = JSON.parse(stdout) as Record<string, unknown>;
  }
  return {
    exitCode,
    stdout,
    stderr,
    ...(parsedJson ? { json: parsedJson } : {})
  };
}

export function runQualityValidate(
  targetRootDir: string,
  options: { allowOrphans?: boolean; qualityDir?: string; vendorDir?: string } = {}
): QualityCliResult {
  const qDir = options.qualityDir ?? join(targetRootDir, "quality");
  const args = ["validate", qDir, "--format", "json"];
  if (options.allowOrphans) {
    args.push("--allow-orphans");
  }
  return runQualityCommand(targetRootDir, args, { vendorDir: options.vendorDir });
}

export function runQualityMatrix(
  targetRootDir: string,
  options: { qualityDir?: string; outPath?: string; vendorDir?: string } = {}
): QualityCliResult {
  const qDir = options.qualityDir ?? join(targetRootDir, "quality");
  const args = ["matrix", qDir];
  if (options.outPath) {
    args.push("--out", options.outPath);
  }
  return runQualityCommand(targetRootDir, args, { vendorDir: options.vendorDir });
}

export function runQualityGates(
  targetRootDir: string,
  options: { qualityDir?: string; gatesPath?: string; vendorDir?: string } = {}
): QualityCliResult {
  const qDir = options.qualityDir ?? join(targetRootDir, "quality");
  const args = ["gates", qDir, "--format", "json"];
  if (options.gatesPath) {
    args.push("--gates", options.gatesPath);
  }
  return runQualityCommand(targetRootDir, args, { vendorDir: options.vendorDir });
}
