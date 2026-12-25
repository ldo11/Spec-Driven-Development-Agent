# Team Bookmark Vault — 8-Phase Dogfooding Fixture

This directory contains a complete, deterministic 8-phase dogfooding run of **Spec-Driven Development Agent (`sdd`)** using the zero-key `mock` provider (`npx sdd demo --out ./examples/team-bookmark-vault`).

## Generated Artifacts

- **`.spec/`**: `config.json`, `state.json` (all 8 phases `COMPLETED`, Gates `a`/`b`/`c`/`d` `APPROVED`), `phase-gates.json`, `intake.json`, `freeze.json` (SHA-256 requirement freeze), `architecture.json`, `db-design.json`, `code-graph.json` (extracted from real TypeScript AST), `tasks.json` (`TASK-001..003` completed), `qa-review.json`, `release-report.json`, `github-governance.json`, `budget.json`, and `audit.jsonl`.
- **`quality/`**: Pure `Quality-app-skill` v1.1 `requirements.json` (`REQ-001..003`), `quality-gates.json`, `test-cases.json` (`TC-001..003`), `results/junit.xml`, `results/e2e-junit.xml`, and zero-CDN `traceability-matrix.html`.
- **Implementation, Tests & Reference Adapter Templates**: `src/` (`domain`, `data`, `service`, `api`), `tests/` (`unit`, `automation`, `e2e`), `.github/workflows/` (`sdd-pr-ci-neon.yml`, `sdd-deploy-azure-oidc.yml`), `prisma/schema.prisma`, `playwright.config.ts`, and `Dockerfile`.
