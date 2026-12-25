# CLI, Multi-Provider & Reference Adapter Guide

## 1. Configuring BYO-Key Providers & Cross-Provider Phase 4 QA

After running `sdd init`, edit `.spec/config.json` to route roles to OpenAI, Anthropic, Gemini, Ollama, or the offline `mock` provider. **Never place raw API keys inside `.spec/config.json`** (`validateConfig` and `assertNoSecrets` reject raw secrets); specify the environment variable name via `apiKeyEnv`:

```json
{
  "schemaVersion": "1.0",
  "project": "Team Bookmark Vault",
  "language": "en",
  "prStrategy": "per-milestone",
  "allowDestructiveMigration": false,
  "defaultProvider": "openai",
  "roleModels": {
    "intake": { "provider": "openai", "model": "gpt-4o-mini", "apiKeyEnv": "OPENAI_API_KEY" },
    "product_owner": { "provider": "openai", "model": "gpt-4o", "apiKeyEnv": "OPENAI_API_KEY" },
    "architect_dba": { "provider": "openai", "model": "gpt-4o", "apiKeyEnv": "OPENAI_API_KEY" },
    "senior_qa_review": { "provider": "anthropic", "model": "claude-3-7-sonnet-latest", "apiKeyEnv": "ANTHROPIC_API_KEY" },
    "senior_dev": { "provider": "openai", "model": "gpt-4o", "apiKeyEnv": "OPENAI_API_KEY" },
    "qa_automation": { "provider": "gemini", "model": "gemini-2.5-pro", "apiKeyEnv": "GEMINI_API_KEY" },
    "release_manager": { "provider": "openai", "model": "gpt-4o-mini", "apiKeyEnv": "OPENAI_API_KEY" },
    "qa_e2e": { "provider": "ollama", "model": "qwen2.5-coder:7b", "baseUrl": "http://127.0.0.1:11434" }
  },
  "budget": {
    "maxRunTokens": 500000,
    "maxRunUsd": 5.0,
    "maxPhaseTokens": 100000,
    "maxPhaseUsd": 1.5
  },
  "limits": {
    "maxClarificationRounds": 3,
    "maxQaCycles": 3,
    "maxCiFixes": 3,
    "maxStagingDefectCycles": 2,
    "maxFilesPerTask": 6
  }
}
```

## 2. Reference Adapter Templates (Zero Live Provisioning)

Phase 7 scaffolds templates for the reference stack (**Next.js/TypeScript + Prisma + Neon Postgres + Azure Container Apps + Playwright**):

- `.github/workflows/sdd-pr-ci-neon.yml`: Creates an ephemeral Neon database branch per Pull Request (`neondatabase/create-branch-action@v5`), applies Prisma migrations, runs 100% coverage & `sdd doctor`, and deletes the Neon branch when the PR closes.
- `.github/workflows/sdd-deploy-azure-oidc.yml`: Authenticates to Azure via **federated OIDC** (`azure/login@v2`, `id-token: write`—no static client secrets), deploys to staging Azure Container Apps against a persistent Neon `staging` branch, runs Playwright E2E, and gates `production` deployment behind GitHub Environment `production` Required Reviewers (**Human Gate d**).
- `.spec/github-governance.json`: Reference GitHub branch protection rules (**Human Gate c** before merge to `main`) and environment protection settings.

> **Important**: `sdd` only generates workflow and config templates locally; it never provisions cloud resources or incurs cloud spend on your behalf.

## 3. Evaluation Harness

- **Offline 7-Scenario Suite** (`npm run eval` / `npx sdd eval`): Verifies the full 8-phase lifecycle, ambiguous/injected intake escalation, post-freeze SHA-256 drift detection & `sdd change`, destructive migration blocking, Phase 4 orphan-REQ catch, Phase 5 anti-gaming & diff-coverage enforcement, and `BudgetLedger` / retry-cap fail-closed behavior.
- **Opt-In Live Smoke Check** (`npm run eval:smoke` / `npx sdd eval --smoke`): Skips cleanly with exit code `0` unless `SDD_SMOKE_PROVIDER` (`openai` | `anthropic` | `gemini` | `ollama`) and its corresponding API key environment variable are exported.
