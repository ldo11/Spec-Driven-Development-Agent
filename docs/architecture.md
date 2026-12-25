# Architecture Overview

## 1. Dual-Directory Artifact Boundary (`.spec/` vs `quality/`)

`Spec-Driven-Development-Agent` reuses [`ldo11/Quality-app-skill`](https://github.com/ldo11/Quality-app-skill) without duplicating or fork-mutating its schemas:

- **`quality/`**: Pure `Quality-app-skill` artifacts (`requirements.json`, `test-cases.json`, `quality-gates.json`, `security-findings.json`, `perf-results.json`, `results/*.xml`, `traceability-matrix.html`), validated directly by `quality.py`.
- **`.spec/`**: Versioned SDD workflow state and phase artifacts:
  - `config.json`: Project settings, per-role provider/model routing (referencing environment variable names only, never raw API keys), PR strategy (`per-milestone` default or `per-task`), token/USD budget caps, and retry limits.
  - `state.json`: Resumable 8-phase state machine, per-phase attempt counters, active human gate status (`a`, `b`, `c`, `d`), and escalation reason when paused in `WAITING_FOR_HUMAN`.
  - `phase-gates.json`: Stage-aware SDD policy profiles (freeze, design, implementation, release).
  - `audit.jsonl`: Append-only, secret-redacted JSON Lines audit trail of phase transitions, decisions, clarifications, and gate approvals.

Artifacts across `.spec/` and `quality/` join strictly via canonical IDs (`REQ-001`, `TC-001`, `COMP-001`, `TASK-001`).

## 2. Human Gates & Native GitHub Enforcement

1. **Gate (a)** — After Phase 2 requirement freeze: locks `quality/requirements.json` with a SHA-256 freeze manifest; post-freeze edits require `sdd change` impact analysis.
2. **Gate (b)** — After Phase 4 Senior QA review: requires zero unresolved ambiguities and 100% deterministic `REQ -> component -> task -> TC` coverage.
3. **Gate (c)** — Before merging to `main`: enforced both in `.spec/state.json` and natively via GitHub branch protection PR review rules.
4. **Gate (d)** — Before production deployment: enforced via GitHub Environment `Required Reviewers` on the `production` environment (with Azure OIDC templates; no static cloud credentials in repo).

## 3. Defense-in-Depth Safety Guardrails

- **Secret Redaction & Leak Prevention**: `assertNoSecrets` blocks writing credentials to `.spec/` or sending raw secrets to model providers; `redactSecrets` scrubs audit logs and untrusted inputs.
- **Prompt-Injection Isolation**: Untrusted repository files and issue text pass through `scanUntrustedInput`, flagging instruction-override, secret-exfiltration, and gate-bypass patterns inside explicit isolation tags.
- **Destructive Migration & Command Guard**: `DROP TABLE`, `DROP COLUMN`, and `TRUNCATE` are blocked by default in automated workflows unless `--allow-destructive-migration` is explicitly enabled together with manual backup confirmation.
- **Bounded Cost & Retry Loops**: Hard token/USD caps per phase and per run, <=6 files per task, max 3 QA cycles, max 3 CI auto-fix attempts, and max 2 staging defect cycles—failing closed to `WAITING_FOR_HUMAN`.
