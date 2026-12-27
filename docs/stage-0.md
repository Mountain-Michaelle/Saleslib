# Guardrail evidence

Backend 4.2 §§7, 13–16, 21 and 23 govern this stage. Frontend 1.3 §§3–5 and 15–16 govern the separate browser foundation.

| Setup item | Evidence | Outstanding |
| --- | --- | --- |
| Repository and decisions | npm workspaces, .nvmrc, architecture tests, ADR and threat model | Hosted architecture proof and provider selection |
| Roles and migrations | infra/bootstrap.sql, migration lint, fresh PostgreSQL 16 and 17, runtime catalog checks | Direct and pooled staging checks passed in run 52059183206 |
| Gateway and isolation | tests/isolation on direct, transaction-pooled and restored connections, tests/security for TLS and configuration | Repeat when credentials or endpoints change |
| CI | Guardrails workflow on push and pull request, secret scan, audit and real browser | Confirm both runs on each revision |
| Observability | Structured request and error logs, live and ready probes, Chromium failure and recovery assertions | Connect external tracking and alert delivery |
| Recovery | Logical restore, repeated isolation suite, verified base backup and replay to a named point | Enable managed PITR, encrypted nightly upload and monthly offsite drill. Target at most five minutes of lost writes and recovery within hours. |

The fresh restore and per-commit CI gate passed. Stage 1 policy work has started. Hosted backup activation remains open before product tables. No customer tables or authentication flows are exposed. Chromium currently exercises live health responses. The React shell, contracts, session lifecycle, CSP rollout, production bundle budgets and 50,000-contact reference proof remain separate frontend prerequisites before feature rollout.
