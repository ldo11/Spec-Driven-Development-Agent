import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type JsonSchemaNode, validateJsonSchema } from "./jsonSchema.js";

export type SpecArtifactName =
  | "architecture"
  | "budget"
  | "code-graph"
  | "coverage-exclusions"
  | "db-design"
  | "freeze"
  | "intake"
  | "qa-review"
  | "release-report"
  | "tasks";

export function getPackageRootDir(): string {
  const thisDir = dirname(fileURLToPath(import.meta.url));
  return join(thisDir, "..", "..");
}

export function loadSpecSchema(artifact: SpecArtifactName, schemasDir?: string): JsonSchemaNode {
  const baseDir = schemasDir ?? join(getPackageRootDir(), "schemas");
  const raw = readFileSync(join(baseDir, `${artifact}.schema.json`), "utf8");
  return JSON.parse(raw) as JsonSchemaNode;
}

export function validateSpecArtifact(
  artifact: SpecArtifactName,
  payload: unknown,
  schemasDir?: string
): string[] {
  const schema = loadSpecSchema(artifact, schemasDir);
  return validateJsonSchema(payload, schema);
}

export function assertValidSpecArtifact(
  artifact: SpecArtifactName,
  payload: unknown,
  schemasDir?: string
): void {
  const errors = validateSpecArtifact(artifact, payload, schemasDir);
  if (errors.length > 0) {
    throw new Error(`Invalid ${artifact} artifact: ${errors.join("; ")}`);
  }
}
