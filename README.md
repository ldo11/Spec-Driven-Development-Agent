# Spec-Driven Development Agent (`sdd`)

[![CI](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> Tiếng Việt: [README.vi.md](README.vi.md)

**Spec-Driven Development Agent (`sdd`)** is a local-first CLI and TypeScript core library (Node.js 22+) that takes a software product idea through an audited, deterministic **8-phase engineering lifecycle** with human-in-the-loop approval gates, AST-verified code graphs, anti-gaming coverage verification, and seamless [`Quality-app-skill`](https://github.com/ldo11/Quality-app-skill) requirement-to-test traceability.

## 8-Phase Lifecycle & Human Gates

| Phase | Role | Core Artifacts | Gate |
| --- | --- | --- | --- |
| **1** | Intake & Clarification | `.spec/intake.json` (use cases, resolved ambiguities, confirmations) | — |
| **2** | Product Owner | `quality/requirements.json`, `quality/quality-gates.json`, `.spec/freeze.json` | **Gate (a)** After Requirement Freeze |
| **3** | Architect & DBA | `.spec/architecture.json`, `.spec/db-design.json`, `.spec/code-graph.json`, `.spec/tasks.json` | — |
| **4** | Senior QA Review | `quality/test-cases.json` (ISTQB pre-code), `.spec/qa-review.json` | **Gate (b)** After Design & QA Review |
| **5** | Senior Dev | Per-task code + 100% V8 diff coverage + AST anti-gaming lint | — |
| **6** | QA Automation | Per-task automation tests, JUnit XML results, `quality/traceability-matrix.html` | — |
| **7** | Release Manager | GitHub Actions CI/CD templates, PR creation (`per-milestone` / `per-task`), bounded CI auto-fix | **Gate (c)** Before Merge to `main` |
| **8** | QA Deployed E2E | Staging E2E verification report, production release readiness | **Gate (d)** Before Prod Deploy |

## Key Design Principles

- **Zero-Key Deterministic Mode + BYO-Key Multi-Provider**: Ships with a deterministic `mock` provider so CI and full 8-phase dogfooding demos run offline with zero API keys or spend, alongside thin `fetch` adapters for OpenAI, Anthropic, Gemini, and Ollama.
- **Pure `Quality-app-skill` Compatibility**: Keeps `quality/*.json` 100% compliant with `Quality-app-skill`'s `"additionalProperties": false` schemas; SDD state and extensions live cleanly in `.spec/`.
- **Strict Cost, Loop & Safety Guardrails**: Per-phase and per-run token/USD hard caps, bounded fix loops failing closed to `WAITING_FOR_HUMAN`, secret redaction before provider calls or disk writes, prompt-injection sanitization, and default blocking of destructive SQL migrations (`DROP TABLE` / `DROP COLUMN`).
- **Bilingual CLI & Prompts**: Supports English (`en`) and Vietnamese (`vi`).

## Quick Start

```bash
npm install
npm run build

# Initialize .spec/ and quality/ inside a target repository
npx sdd init --project "My Product" --lang en

# Inspect phase & gate status or run workspace health/drift checks
npx sdd status
npx sdd doctor
```

## Architecture Documentation

See [docs/architecture.md](docs/architecture.md) for details on state storage, `.spec/` vs `quality/` boundaries, and safety guardrails.

## License

MIT © Luat Do (`ldo11`)
