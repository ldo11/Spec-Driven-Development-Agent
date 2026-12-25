import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DbDesignArtifact } from "../ast/dagValidator.js";
import { getDbDesignPath } from "../phases/phase3ArchitectDba.js";
import { assertNoSecrets } from "../security/guardrails.js";
import { getPackageRootDir } from "../validation/artifactValidator.js";

export interface StackAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly stackSummary: string;
  scaffold(targetRootDir: string): string[];
}

function mapSqlTypeToPrisma(sqlType: string): string {
  const lower = sqlType.toLowerCase();
  if (lower.includes("[]")) {
    return "String[]";
  }
  if (lower.includes("int")) {
    return "Int";
  }
  if (lower.includes("bool")) {
    return "Boolean";
  }
  return "String";
}

function toPascalCase(snake: string): string {
  return snake
    .split(/[_-]+/)
    .filter(Boolean)
    .map((s) => s[0]!.toUpperCase() + s.slice(1))
    .join("");
}

export function renderPrismaSchemaFromDbDesign(dbDesign?: DbDesignArtifact): string {
  const header = [
    "// Reference Adapter: Next.js + TypeScript + Prisma + Neon Postgres",
    "// Uses DATABASE_URL from environment (ephemeral Neon PR branch or staging/prod OIDC secret).",
    "datasource db {",
    '  provider = "postgresql"',
    '  url      = env("DATABASE_URL")',
    "}",
    "",
    "generator client {",
    '  provider = "prisma-client-js"',
    "}"
  ];

  if (!dbDesign || dbDesign.tables.length === 0) {
    header.push(
      "",
      "model HealthCheck {",
      "  id        String   @id @default(uuid())",
      "  createdAt DateTime @default(now())",
      "}"
    );
    return `${header.join("\n")}\n`;
  }

  for (const table of dbDesign.tables) {
    header.push("", `model ${toPascalCase(table.name)} {`);
    for (const col of table.columns) {
      const pType = mapSqlTypeToPrisma(col.type);
      const optionalSuffix = col.nullable && !pType.endsWith("[]") ? "?" : "";
      const pkAttr = col.name === table.primaryKey ? " @id" : "";
      header.push(`  ${col.name} ${pType}${optionalSuffix}${pkAttr}`);
    }
    header.push(`  @@map("${table.name}")`, "}");
  }

  return `${header.join("\n")}\n`;
}

export function renderPlaywrightConfig(): string {
  return [
    "// Reference Adapter: Playwright Deployed Staging E2E Configuration (template only)",
    "export default {",
    '  testDir: "./tests/e2e",',
    "  retries: 0,",
    "  use: {",
    '    baseURL: process.env.STAGING_BASE_URL ?? "http://127.0.0.1:3000",',
    '    trace: "retain-on-failure"',
    "  }",
    "};",
    ""
  ].join("\n");
}

export function renderAzureContainerAppsDockerfile(): string {
  return [
    "# Reference Adapter: Minimal Node.js 22 container for Azure Container Apps",
    "FROM node:22-alpine AS runner",
    "WORKDIR /app",
    "ENV NODE_ENV=production",
    "COPY package*.json ./",
    "RUN npm ci --omit=dev",
    "COPY . .",
    "EXPOSE 3000",
    'CMD ["npm", "start"]',
    ""
  ].join("\n");
}

function writeCheckedFile(targetRootDir: string, relPath: string, content: string): string {
  assertNoSecrets(content, relPath);
  const abs = join(targetRootDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return relPath;
}

export const NEXTJS_PRISMA_NEON_AZURE_ADAPTER: StackAdapter = {
  id: "nextjs-ts-prisma-neon-azure-playwright",
  displayName: "Next.js/TS + Prisma + Neon Postgres + Azure Container Apps + Playwright",
  stackSummary: "GitHub Actions -> Neon DB branch-per-PR -> Azure Container Apps via OIDC -> Playwright E2E",
  scaffold(targetRootDir: string): string[] {
    const templatesDir = join(getPackageRootDir(), "templates", "github-actions");
    const prCiYml = readFileSync(join(templatesDir, "pr-ci-neon.yml"), "utf8");
    const deployYml = readFileSync(
      join(templatesDir, "deploy-staging-prod-azure-oidc.yml"),
      "utf8"
    );
    const governanceJson = readFileSync(
      join(templatesDir, "branch-protection-and-environments.json"),
      "utf8"
    );

    const dbPath = getDbDesignPath(targetRootDir);
    const dbDesign = existsSync(dbPath)
      ? (JSON.parse(readFileSync(dbPath, "utf8")) as DbDesignArtifact)
      : undefined;

    const written: string[] = [];
    written.push(
      writeCheckedFile(targetRootDir, ".github/workflows/sdd-pr-ci-neon.yml", prCiYml)
    );
    written.push(
      writeCheckedFile(targetRootDir, ".github/workflows/sdd-deploy-azure-oidc.yml", deployYml)
    );
    written.push(
      writeCheckedFile(targetRootDir, ".spec/github-governance.json", governanceJson)
    );
    written.push(
      writeCheckedFile(
        targetRootDir,
        "prisma/schema.prisma",
        renderPrismaSchemaFromDbDesign(dbDesign)
      )
    );
    written.push(
      writeCheckedFile(targetRootDir, "playwright.config.ts", renderPlaywrightConfig())
    );
    written.push(
      writeCheckedFile(targetRootDir, "Dockerfile", renderAzureContainerAppsDockerfile())
    );
    return written;
  }
};
