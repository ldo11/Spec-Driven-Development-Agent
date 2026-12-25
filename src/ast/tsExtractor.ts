import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, normalize, posix, relative } from "node:path";
import ts from "typescript";

export interface LayerRule {
  name: string;
  allowedImports: string[];
}

export interface ArchitectureComponent {
  id: string;
  name: string;
  layer: string;
  responsibility: string;
  reqIds: string[];
}

export interface ArchitectureArtifact {
  schemaVersion: "1.0";
  stack: string;
  layers: LayerRule[];
  components: ArchitectureComponent[];
}

export interface CodeGraphNode {
  file: string;
  layer: string;
  componentId?: string;
  exports: string[];
  imports: string[];
}

export interface CodeGraphArtifact {
  schemaVersion: "1.0";
  generatedFrom: "design" | "typescript-ast";
  nodes: CodeGraphNode[];
}

function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function collectTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "coverage") {
        continue;
      }
      files.push(...collectTsFiles(full));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".d.ts")
    ) {
      files.push(full);
    }
  }
  return files.sort();
}

export function inferLayerFromPath(
  relFile: string,
  knownLayerMap?: Record<string, { layer: string; componentId?: string }>
): { layer: string; componentId?: string } {
  const mapped = knownLayerMap?.[relFile];
  if (mapped) {
    return mapped;
  }
  const parts = relFile.toLowerCase().split("/");
  for (const candidate of ["domain", "data", "db", "service", "api", "ui"]) {
    if (parts.includes(candidate)) {
      return { layer: candidate === "db" ? "data" : candidate };
    }
  }
  return { layer: "app" };
}

function resolveRelativeSpecifier(
  importerRelPosix: string,
  specifier: string,
  knownFiles: ReadonlySet<string>
): string {
  if (!specifier.startsWith(".")) {
    return specifier;
  }
  const importerDir = posix.dirname(importerRelPosix);
  const rawJoined = toPosixPath(normalize(posix.join(importerDir, specifier)));
  const stripped = rawJoined.replace(/\.(?:js|jsx|mjs|cjs)$/, "");

  for (const candidate of [
    rawJoined,
    `${stripped}.ts`,
    `${stripped}.tsx`,
    `${stripped}/index.ts`,
    `${stripped}/index.tsx`
  ]) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }
  return `${stripped}.ts`;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) {
    return false;
  }
  const modifiers = ts.getModifiers(node);
  return Boolean(modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

export function parseTsSourceNode(
  relFilePosix: string,
  sourceText: string,
  knownFiles: ReadonlySet<string>,
  layerInfo: { layer: string; componentId?: string }
): CodeGraphNode {
  const scriptKind = relFilePosix.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(
    relFilePosix,
    sourceText,
    ts.ScriptTarget.ES2023,
    true,
    scriptKind
  );

  const exportsSet = new Set<string>();
  const importsSet = new Set<string>();

  sf.forEachChild((node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      importsSet.add(
        resolveRelativeSpecifier(relFilePosix, node.moduleSpecifier.text, knownFiles)
      );
      return;
    }

    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        importsSet.add(
          resolveRelativeSpecifier(relFilePosix, node.moduleSpecifier.text, knownFiles)
        );
      }
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          exportsSet.add(el.name.text);
        }
      } else {
        exportsSet.add("*");
      }
      return;
    }

    if (ts.isExportAssignment(node)) {
      exportsSet.add("default");
      return;
    }

    if (hasExportModifier(node)) {
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isEnumDeclaration(node)
      ) {
        exportsSet.add(node.name?.text || "default");
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            exportsSet.add(decl.name.text);
          }
        }
      }
    }
  });

  return {
    file: relFilePosix,
    layer: layerInfo.layer,
    ...(layerInfo.componentId ? { componentId: layerInfo.componentId } : {}),
    exports: [...exportsSet].sort(),
    imports: [...importsSet].sort()
  };
}

export function extractTypeScriptCodeGraph(
  projectRootDir: string,
  options: {
    scanDirs?: string[];
    knownLayerMap?: Record<string, { layer: string; componentId?: string }>;
  } = {}
): CodeGraphArtifact {
  const dirs = options.scanDirs ?? ["src"];
  const absFiles: string[] = [];
  for (const relDir of dirs) {
    absFiles.push(...collectTsFiles(join(projectRootDir, relDir)));
  }

  const relFiles = absFiles.map((abs) => toPosixPath(relative(projectRootDir, abs)));
  const knownSet = new Set<string>(relFiles);

  const nodes = absFiles.map((abs, idx) => {
    const rel = relFiles[idx]!;
    const source = readFileSync(abs, "utf8");
    const layerInfo = inferLayerFromPath(rel, options.knownLayerMap);
    return parseTsSourceNode(rel, source, knownSet, layerInfo);
  });

  return {
    schemaVersion: "1.0",
    generatedFrom: "typescript-ast",
    nodes
  };
}

export function validateLayerRules(
  codeGraph: CodeGraphArtifact,
  architecture: Pick<ArchitectureArtifact, "layers">
): string[] {
  const violations: string[] = [];
  const allowedByLayer = new Map<string, Set<string>>(
    architecture.layers.map((l) => [l.name, new Set([l.name, ...l.allowedImports])])
  );
  const nodeByFile = new Map<string, CodeGraphNode>(codeGraph.nodes.map((n) => [n.file, n]));

  for (const node of codeGraph.nodes) {
    const allowedTargets = allowedByLayer.get(node.layer);
    if (!allowedTargets) {
      violations.push(
        `File '${node.file}' belongs to undeclared layer '${node.layer}'`
      );
      continue;
    }
    for (const imp of node.imports) {
      const targetNode = nodeByFile.get(imp);
      if (!targetNode) {
        continue;
      }
      if (!allowedTargets.has(targetNode.layer)) {
        violations.push(
          `Layer violation: '${node.file}' (${node.layer}) cannot import '${targetNode.file}' (${targetNode.layer})`
        );
      }
    }
  }

  return violations;
}

export function getOneHopContextFiles(
  codeGraph: CodeGraphArtifact,
  targetFiles: readonly string[]
): string[] {
  const targetSet = new Set<string>(targetFiles);
  const contextSet = new Set<string>(targetFiles);
  const knownFiles = new Set<string>(codeGraph.nodes.map((n) => n.file));

  for (const node of codeGraph.nodes) {
    if (targetSet.has(node.file)) {
      for (const imp of node.imports) {
        if (knownFiles.has(imp)) {
          contextSet.add(imp);
        }
      }
    } else if (node.imports.some((imp) => targetSet.has(imp))) {
      contextSet.add(node.file);
    }
  }

  return [...contextSet].sort();
}
