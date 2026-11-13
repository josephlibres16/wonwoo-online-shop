# Build plan for Claude Code — Wonwoo Online Shop

Use **Opus 5.5** as the everyday model, drop to **Sonnet 5.5** for routine pages and **Haiku 5.5** for searching and small chores, and bring in **Fable 5.2** only for the few hard, high-risk parts: the database design, stock and payment logic, and the final security review.

## Which model for what

| Model | `/model` alias | Price (input / output per 1M tokens) | Use it in this project for |
| --- | --- | --- | --- |
| Claude Fable 5.2 | `fable` | $8 / $40 | Hardest, highest-risk work: database and RLS design, stock and payment race conditions, a bug nothing else can crack, pre-launch security review |
| Claude Opus 5.5 | `opus` | $4 / $20 | Default for most building: checkout, receipt upload, payment verification, planning each phase |
| Claude Sonnet 5.5 | `sonnet` | $2 / $10 | Routine features: pages, forms, admin CRUD screens, emails, deployment config |
| Claude Haiku 5.5 | `haiku` | from $0.10 / $0.50 | Searching the codebase, running tests and lint, renames, small fixes, docs |

**Effort** is the second dial (`/effort low | medium | high | xhigh | max`). Opus, Sonnet and Haiku 5.5 default to `medium`. Use `high` for bug fixes in existing code, `xhigh`/`max` only for deep reviews. When an answer is wrong, raise effort first, then switch to a bigger model.

`/model opusplan` = Opus while planning, Sonnet while writing code.

## Build phases (MVP)

Build in this order. Start every phase in **plan mode** (Shift+Tab) so Claude proposes a plan you approve before it writes code.

| # | Phase | What gets built | Model | Effort |
| --- | --- | --- | --- | --- |
| 0 | Architecture | Folder structure, API routes, database schema (products, versions, orders, order items, payments, receipts, stock holds, POB slots), RLS policies | **Fable** | high |
| 1 | Project setup | Vite + React + Tailwind, Express API, Dockerfile, Docker Compose, Supabase CLI local stack, Vercel config, ESLint, Prettier | Sonnet | medium |
| 2 | Database | Migrations, RLS policies, seed data | Opus | high |
| 3 | Auth and roles | Supabase Auth sign-up/login/reset, profiles with customer/staff/owner, protected routes | Sonnet | high |
| 4 | Design system | Concept D layout: header, category bar, footer, product card, buttons, badges, forms (give it the PNG mockups) | Sonnet | medium |
| 5 | Catalog | Home, catalog, search, product page with version picker and pre-order box | Sonnet | medium |
| 6 | Cart and checkout | Cart, PH address form, fees, order splitting, **stock and POB holds in a database transaction**, per-customer limits | **Opus** | high |
| 7 | Receipt upload | Private bucket, signed URLs, server-side file checks, multiple payments per order, balance due | **Opus** | high |
| 8 | Admin: payments | Verification queue, auto-checks (amount, reused reference, duplicate image), approve/reject, audit log | **Opus** | high |
| 9 | Admin: shop | Orders, products, pre-order batches, settings, bank accounts | Sonnet | medium |
| 10 | Customer account | My orders, order timeline, addresses, settings | Sonnet | medium |
| 11 | Emails and jobs | Transactional emails, payment reminders, auto-cancel unpaid orders (Vercel Cron or pg_cron) | Sonnet | medium |
| 12 | Tests | Tests for checkout, stock holds, payments; GitHub Actions | Sonnet to write, Haiku to run/fix | high / low |
| 13 | Security review | RLS, auth, uploads, rate limits, secrets, race conditions | **Fable** | max |
| 14 | Deploy | Vercel production + previews, Supabase production project, env vars, domain | Sonnet | high |

Phase 2 features (group orders, wishlist, vouchers, reviews, reports, OCR): mostly Sonnet at `medium`; use Opus for anything touching stock, money or permissions.

## Claude Code setup

1. **Put the spec in the repo:** `docs/feature-spec.md` and the Concept D PNGs in `docs/design/`.
2. **Write a `CLAUDE.md`** at the repo root:
   - Stack: React (Vite) + Tailwind, Express in Docker, Supabase (Postgres, Auth, Storage), deployed on Vercel
   - Commands: start Docker Compose and Supabase locally, run tests, run lint
   - Rules: money in centavos as integers; every table has RLS; stock and POB changes only inside a database transaction; receipts only in the private bucket; never commit `.env`
   - Where things are: `docs/feature-spec.md`, `docs/design/`
3. **Default model** in `.claude/settings.json`:

```json
{
  "model": "opus",
  "effortLevel": "medium",
  "env": {
    "ANTHROPIC_DEFAULT_FABLE_MODEL": "claude-fable-5-2"
  }
}
```

The `env` line makes `/model fable` use Fable 5.2 (otherwise the alias points to Fable 5.1).

4. **Subagents** in `.claude/agents/`, each with its own model:

| Subagent | Model | Effort | Job |
| --- | --- | --- | --- |
| `explorer` | haiku | low | Find files and answer "where is X handled?" |
| `test-runner` | haiku | low | Run tests and lint, fix simple failures, report the rest |
| `ui-builder` | sonnet | medium | Build pages from the PNG mockups and design system |
| `reviewer` | opus | high | Review each finished phase for bugs, missing RLS, spec gaps |
| `security-auditor` | fable | max | Pre-launch review of auth, RLS, uploads, payments, race conditions |

Example `.claude/agents/explorer.md`:

```markdown
---
name: explorer
description: Read-only codebase search. Use to find where something is implemented.
model: haiku
effort: low
tools: Read, Grep, Glob
---
Find the files and functions relevant to the question and summarise them briefly with file paths.
```

## Working rhythm and cost tips

- **One phase per session:** `/clear`, point Claude at the phase row and spec section, plan, build, test, commit.
- **Plan big, build small:** `/model opusplan` for routine phases.
- **Escalate when stuck:** `/effort high` → `/model opus` → `/model fable`, then switch back.
- **Delegate reading** to `explorer` so searches don't fill the main chat.
- **Commit after every working step.**
- **Watch usage** with `/cost` (API) or `/usage` (subscription). Fable and Opus use up plan limits faster than Sonnet and Haiku.

Sources: Claude Code model configuration (https://code.claude.com/docs/en/model-config.md), Claude models overview (https://platform.claude.com/docs/about-claude/models/overview)
