import { readFileSync } from "node:fs";
import ts from "typescript";

export type AntiGamingRule =
  | "focused-or-skipped-test"
  | "assertion-free-test"
  | "tautological-assertion"
  | "coverage-ignore-comment";

export interface TestLintViolation {
  file: string;
  line: number;
  rule: AntiGamingRule;
  message: string;
}

const TEST_FN_NAMES = new Set(["it", "test"]);
const SUITE_OR_TEST_NAMES = new Set(["it", "test", "describe"]);
const FORBIDDEN_MODIFIERS = new Set(["only", "skip", "todo"]);
const COVERAGE_IGNORE_RE = /\b(?:v8|c8|istanbul)\s+ignore\b/i;

function getLineNumber(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function extractPrimitiveLiteral(node: ts.Expression): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return `str:${node.text}`;
  }
  if (ts.isNumericLiteral(node)) {
    return `num:${node.text}`;
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) {
    return "bool:true";
  }
  if (node.kind === ts.SyntaxKind.FalseKeyword) {
    return "bool:false";
  }
  if (node.kind === ts.SyntaxKind.NullKeyword) {
    return "null";
  }
  return undefined;
}

function isAssertionCall(node: ts.CallExpression): boolean {
  if (ts.isIdentifier(node.expression)) {
    return node.expression.text === "expect" || node.expression.text === "assert";
  }
  if (ts.isPropertyAccessExpression(node.expression)) {
    if (
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "assert"
    ) {
      return true;
    }
    if (
      ts.isCallExpression(node.expression.expression) &&
      isAssertionCall(node.expression.expression)
    ) {
      return true;
    }
  }
  return false;
}

function checkTautologicalCall(
  sf: ts.SourceFile,
  file: string,
  node: ts.CallExpression
): TestLintViolation | undefined {
  // Pattern 1: expect(<lit>).toBe(<lit>) / toEqual(<lit>) / toStrictEqual(<lit>) / toBeTruthy() / toBeFalsy()
  if (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isCallExpression(node.expression.expression) &&
    ts.isIdentifier(node.expression.expression.expression) &&
    node.expression.expression.expression.text === "expect"
  ) {
    const matcher = node.expression.name.text;
    const subjectArg = node.expression.expression.arguments[0];
    if (!subjectArg) {
      return undefined;
    }
    const subjectLit = extractPrimitiveLiteral(subjectArg);
    if (!subjectLit) {
      return undefined;
    }
    if (
      (matcher === "toBeTruthy" && subjectLit === "bool:true") ||
      (matcher === "toBeFalsy" && subjectLit === "bool:false")
    ) {
      return {
        file,
        line: getLineNumber(sf, node.getStart(sf)),
        rule: "tautological-assertion",
        message: `Tautological assertion 'expect(${subjectLit.split(":")[1]}).${matcher}()'`
      };
    }
    if (
      (matcher === "toBe" || matcher === "toEqual" || matcher === "toStrictEqual") &&
      node.arguments[0]
    ) {
      const expectedLit = extractPrimitiveLiteral(node.arguments[0]);
      if (expectedLit === subjectLit) {
        return {
          file,
          line: getLineNumber(sf, node.getStart(sf)),
          rule: "tautological-assertion",
          message: `Tautological literal self-comparison in 'expect(...).${matcher}(...)'`
        };
      }
    }
  }

  // Pattern 2: assert.equal(<lit>, <sameLit>) / assert.strictEqual(<lit>, <sameLit>) / assert.ok(true)
  if (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "assert"
  ) {
    const method = node.expression.name.text;
    const first = node.arguments[0];
    const second = node.arguments[1];
    if (method === "ok" && first && extractPrimitiveLiteral(first) === "bool:true") {
      return {
        file,
        line: getLineNumber(sf, node.getStart(sf)),
        rule: "tautological-assertion",
        message: "Tautological assertion 'assert.ok(true)'"
      };
    }
    if (
      (method === "equal" || method === "strictEqual") &&
      first &&
      second &&
      extractPrimitiveLiteral(first) !== undefined &&
      extractPrimitiveLiteral(first) === extractPrimitiveLiteral(second)
    ) {
      return {
        file,
        line: getLineNumber(sf, node.getStart(sf)),
        rule: "tautological-assertion",
        message: `Tautological literal self-comparison in 'assert.${method}(...)'`
      };
    }
  }

  return undefined;
}

export function lintCoverageIgnoreComments(
  file: string,
  sourceText: string,
  allowedExclusions: ReadonlySet<string> = new Set()
): TestLintViolation[] {
  if (allowedExclusions.has(file)) {
    return [];
  }
  const violations: TestLintViolation[] = [];
  const lines = sourceText.split("\n");
  lines.forEach((lineText, idx) => {
    if (COVERAGE_IGNORE_RE.test(lineText)) {
      violations.push({
        file,
        line: idx + 1,
        rule: "coverage-ignore-comment",
        message: `Unreviewed coverage ignore directive in '${file}' (must be declared in .spec/coverage-exclusions.json)`
      });
    }
  });
  return violations;
}

export function lintTestSource(
  file: string,
  sourceText: string,
  allowedExclusions: ReadonlySet<string> = new Set()
): TestLintViolation[] {
  const violations: TestLintViolation[] = lintCoverageIgnoreComments(
    file,
    sourceText,
    allowedExclusions
  );

  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.ES2023, true);

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      // Detect it.only / it.skip / test.todo / describe.skip
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        SUITE_OR_TEST_NAMES.has(node.expression.expression.text) &&
        FORBIDDEN_MODIFIERS.has(node.expression.name.text)
      ) {
        violations.push({
          file,
          line: getLineNumber(sf, node.getStart(sf)),
          rule: "focused-or-skipped-test",
          message: `Forbidden '${node.expression.expression.text}.${node.expression.name.text}' modifier`
        });
      }

      // Detect assertion-free it(...) / test(...) blocks
      if (ts.isIdentifier(node.expression) && TEST_FN_NAMES.has(node.expression.text)) {
        const callback = node.arguments[1];
        if (
          callback &&
          (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
        ) {
          let assertionCount = 0;
          const scanBody = (child: ts.Node): void => {
            if (ts.isCallExpression(child) && isAssertionCall(child)) {
              assertionCount += 1;
            }
            ts.forEachChild(child, scanBody);
          };
          ts.forEachChild(callback.body, scanBody);
          if (assertionCount === 0) {
            violations.push({
              file,
              line: getLineNumber(sf, node.getStart(sf)),
              rule: "assertion-free-test",
              message: `Test case in '${file}' contains zero assertions`
            });
          }
        }
      }

      const tautology = checkTautologicalCall(sf, file, node);
      if (tautology) {
        violations.push(tautology);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return violations;
}

export function lintTestFile(
  absPath: string,
  relFile: string,
  allowedExclusions: ReadonlySet<string> = new Set()
): TestLintViolation[] {
  return lintTestSource(relFile, readFileSync(absPath, "utf8"), allowedExclusions);
}
