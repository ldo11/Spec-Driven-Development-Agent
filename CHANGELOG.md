# Changelog

All notable changes to `Spec-Driven-Development-Agent` are documented in this file.

## [1.0.0] - 2026-12-25

### Added
- **M1 — CLI & Core State Machine**: TypeScript (Node.js 22+) CLI (`sdd`) and library, versioned `.spec/` state machine (`state.json`, `config.json`, `phase-gates.json`, `audit.jsonl`), defense-in-depth secret redaction, prompt-injection isolation, destructive SQL/command guardrails, GitHub Actions CI, and bilingual EN/VI support.
- **M2 — Multi-Provider Layer, BudgetLedger & Schemas**: Thin `fetch` BYO-key adapters (`openai`, `anthropic`, `gemini`, `ollama`) + deterministic offline `mock` provider, per-role model routing (`RoleModelRouter`), per-phase and per-run token/USD hard caps (`BudgetLedger`), 10 versioned `.spec/` JSON Schemas, and vendored `ldo11/Quality-app-skill` `v1.1.1` bundle with SHA-256 integrity & upstream drift checks.
- **M3 — Phases 1–2, Freeze & Change Control**: Phase 1 Intake & Clarification runner with deterministic ambiguity detection and bounded clarification loops; Phase 2 Product Owner generating pure `Quality-app-skill` `quality/requirements.json` & `quality/quality-gates.json`; Gate (a) SHA-256 freeze manifest; and `sdd change` transitive impact analysis.
- **M4 — Phases 3–4, AST Code Graph & QA Review**: Phase 3 Architect & DBA runner, TypeScript Compiler API `tsExtractor` + architectural layer-rule validator + 1-hop context slicer, `tasks.json` DAG & DB schema validators, isolated Phase 4 Senior QA review with deterministic 100% `REQ -> component -> task -> TC` audit, pre-code ISTQB `quality/test-cases.json`, and Gate (b).
- **M5 — Phases 5–6, Diff Coverage & Anti-Gaming**: Phase 5 Senior Dev topological task runner regenerating `.spec/code-graph.json` from real TypeScript AST, V8/Istanbul 100% diff-coverage verifier with reviewed `.spec/coverage-exclusions.json`, `testLinter` AST anti-gaming checks, and Phase 6 bounded QA automation with `quality/traceability-matrix.html`.
- **M6 — Phases 7–8 & Reference Adapter**: Phase 7 Release Manager supporting `per-milestone` and `per-task` PR strategies + bounded CI auto-fix (<=3), Neon branch-per-PR & Azure Container Apps OIDC GitHub Actions templates, native GitHub Gates (c) & (d) governance templates, Next.js/TS/Prisma/Neon/Azure/Playwright reference adapter, and Phase 8 deployed staging E2E verification.
- **M7 — Eval Harness, Dogfooding & v1.0.0 Docs**: 7-scenario offline evaluation harness (`sdd eval`), opt-in live provider smoke check (`sdd eval --smoke`), full 8-phase "Team Bookmark Vault" dogfooding demo runner (`sdd demo`) + committed `examples/team-bookmark-vault/` fixture, and complete EN/VI documentation.
