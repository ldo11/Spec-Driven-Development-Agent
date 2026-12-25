# Spec-Driven Development Agent (`sdd`)

[![CI](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Tiếng Việt: [README.vi.md](README.vi.md)

**Spec-Driven Development Agent (`sdd`)** is a local-first TypeScript CLI and core library (Node.js 22+) that takes a product idea through an audited, deterministic **8-phase software engineering lifecycle** with human approval gates, TypeScript Compiler API code-graph validation, V8 diff-coverage & AST anti-gaming enforcement, and native [`Quality-app-skill`](https://github.com/ldo11/Quality-app-skill) requirement-to-test traceability.

---

## 8-Phase Lifecycle & Human Gates

| Phase | Role | Core Artifacts | Human Gate |
| --- | --- | --- | --- |
| **1** | Intake & Clarification | `.spec/intake.json` (use cases `UC-*`, resolved ambiguities `AMB-*`, confirmations) | — |
| **2** | Product Owner | `quality/requirements.json`, `quality/quality-gates.json`, `.spec/freeze.json` | **Gate (a)** After Requirement Freeze |
| **3** | Architect & DBA | `.spec/architecture.json`, `.spec/db-design.json`, `.spec/code-graph.json`, `.spec/tasks.json` | — |
| **4** | Senior QA Review | `quality/test-cases.json` (pre-code ISTQB), `.spec/qa-review.json` | **Gate (b)** After Design & QA Review |
| **5** | Senior Dev | Per-task code (<=6 files/task, 1-hop context slice) + 100% V8 diff coverage + AST anti-gaming | — |
| **6** | QA Automation | Per-task automation tests, `quality/results/junit.xml`, `quality/traceability-matrix.html` | — |
| **7** | Release Manager | Neon PR branch + Azure OIDC templates, PR plan (`per-milestone` / `per-task`), <=3 CI auto-fixes | **Gate (c)** Before Merge to `main` |
| **8** | QA Deployed E2E | Staging E2E verification (`quality/results/e2e-junit.xml`), `.spec/release-report.json` | **Gate (d)** Before Prod Deploy |

---

## Highlights

- **Zero-Key Offline Deterministic Mode**: Ships with a role-aware `mock` provider so CI, the 7-scenario evaluation suite, and the full 8-phase **"Team Bookmark Vault"** dogfooding demo run completely offline with zero API keys and zero spend.
- **BYO-Key Multi-Provider & Per-Role Routing**: Thin `fetch` adapters for **OpenAI**, **Anthropic**, **Gemini**, and **Ollama**, configurable per role in `.spec/config.json` (referencing env var names only—raw keys are rejected), including cross-provider Phase 4 QA review to eliminate correlated model blind spots.
- **Pure `Quality-app-skill` Reuse**: Vendored `ldo11/Quality-app-skill` `v1.1.1` bundle with SHA-256 integrity and upstream drift checks (`sdd vendor check [--remote]`); target repositories with `.agents/skills/quality-app/` automatically take precedence. `quality/*.json` remains 100% compliant with `Quality-app-skill`'s `"additionalProperties": false` schemas.
- **Deterministic Anti-Gaming & Cost/Loop Safety**:
  - SHA-256 requirement freeze verification (`sdd doctor`) and sanctioned post-freeze impact analysis (`sdd change`).
  - Default blocking of destructive SQL migrations (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`) unless `--allow-destructive-migration` and `--confirm-backup` are explicitly passed.
  - TypeScript AST `testLinter` blocking `.only`/`.skip`/`.todo`, assertion-free tests, tautological assertions (`expect(true).toBe(true)`), and unreviewed `v8/c8/istanbul ignore` directives.
  - Hard per-phase and per-run token & USD caps (`BudgetLedger`) plus bounded fix loops (3 clarification rounds, 3 QA cycles, 3 CI auto-fixes, 2 staging defect cycles) failing closed to `WAITING_FOR_HUMAN`.
- **Bilingual CLI & Prompts**: Full English (`--lang en`) and Vietnamese (`--lang vi`) support.

---

## Quick Start & Running the 8-Phase Dogfooding Demo

Requirements: **Node.js >= 22** and **Python >= 3.10** (stdlib only, for `Quality-app-skill`'s `quality.py`).

```bash
git clone https://github.com/ldo11/Spec-Driven-Development-Agent.git
cd Spec-Driven-Development-Agent
npm ci
npm run build

# 1. Run the full 8-phase "Team Bookmark Vault" dogfooding demo offline (zero API keys)
npm run demo -- --out ./examples/team-bookmark-vault-run

# Inspect generated workspace status, drift/integrity doctor checks, and HTML traceability matrix
npx sdd status --root ./examples/team-bookmark-vault-run
npx sdd doctor --root ./examples/team-bookmark-vault-run
ls -la ./examples/team-bookmark-vault-run/.spec ./examples/team-bookmark-vault-run/quality

# 2. Run the 7-scenario offline evaluation harness
npm run eval

# 3. (Optional) Opt into a single-call live BYO-key smoke check ($0.05 hard cap)
SDD_SMOKE_PROVIDER=openai OPENAI_API_KEY=sk-... npm run eval:smoke
```

See the pre-generated dogfooding fixture in [`examples/team-bookmark-vault/`](examples/team-bookmark-vault/) for a complete set of `.spec/` and `quality/` artifacts across all 8 phases.

---

## Step-by-Step Lifecycle CLI Commands

```bash
npx sdd init --project "My Service" --lang en --pr-strategy per-milestone
npx sdd intake --idea "Authenticated RBAC service where team members save and search HTTPS bookmarks by tag."
npx sdd po
npx sdd freeze --by "product-owner" --note "Freeze v1 scope"
npx sdd design
npx sdd qa-review
npx sdd gate approve b --by "qa-lead"
npx sdd implement --commit
npx sdd qa-auto
npx sdd release
npx sdd gate approve c --by "release-lead"
npx sdd e2e
npx sdd gate approve d --by "prod-approver"
```

Post-freeze requirement change with transitive impact analysis:

```bash
npx sdd change --req REQ-001 --summary "Add optional bookmark notes"
```

---

## Documentation

- [Architecture & Guardrails](docs/architecture.md)
- [CLI, Providers & Reference Adapter Guide](docs/cli-guide.md)
- [Changelog](CHANGELOG.md)
- [Tài liệu Tiếng Việt](README.vi.md)

## License

MIT © Luat Do (`ldo11`)
