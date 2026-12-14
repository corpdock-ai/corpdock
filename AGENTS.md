# CorpDock（企坞）Engineering & UI Craftsmanship Guide

> This document is the single source of truth for contributors and AI coding agents working on CorpDock (`corpdock-ai/corpdock`). Follow every rule strictly before editing code or adding new pages.

## 1. Core Architecture & Compatibility

- **Stack**: Go 1.26 (`server/`) + React 19 / TypeScript / Vite / Tailwind CSS (`web/`) + Python 3.12 Sandbox (`sandbox/`) + PostgreSQL 17 (`pgvector` + `pg_trgm`) + RustFS + DocReader gRPC + SearXNG.
- **Enterprise Credits Standard**:
  - Real currency unit prices (`$/1M tokens`) exist **ONLY** inside `web/src/components/ModelsPage.tsx` (internal model procurement configuration).
  - Every other UI surface, input, badge, CSV/HTML/Markdown export, approval card, and IM alert MUST speak strictly in **企业积分 (Credits)** using `web/src/lib/credits.ts` (`usdToCredits`, `creditsToUsd`, `formatCredits`).
  - Keep existing backend JSON keys (`monthly_budget_usd`, `used_budget_usd`, `cost_usd`, `cost_credits`) backward-compatible so existing migrations and all E2E smoke tests stay green.
- **Target Viewport (PC / Desktop Only)**: CorpDock is strictly a **PC / Desktop enterprise workbench** (`≥ 1280px`, primary verification at `1440×900` / `1680×1050`). **Do NOT spend effort adapting, tuning, or regressing mobile (`< 768px`) / phone responsive layouts** — optimize exclusively for desktop ergonomics, information density, keyboard shortcuts, and wide multi-pane workflows.
- **Brand Purity**: Never mention third-party competing commercial product names in `README.md`, `README_EN.md`, `ARCHITECTURE.md`, or `docs/*.md` (enforced by CI).

## 2. Mandatory Reusable UI Components (`web/src/components/ui/`)

Never reinvent pagination, searchable dropdowns, toggle switches, department/employee pickers, or overflow row menus inside individual pages. Always import from `web/src/components/ui`:

| Component / Hook | Import | When It Is Mandatory |
| --- | --- | --- |
| `Pagination` + `usePagination` | `../components/ui` | **Every** table, card grid, or list whose data can grow unbounded (users, traces, audit logs, billing ledger, agents, KBs, documents, chunks, skills, connectors, artifacts, API keys, approvals, automations, memories). |
| `SearchableSelect` | `../components/ui` | **Every** dropdown selecting from dynamic or growing collections (Models, Agents, Knowledge Bases, Users, Departments, Channels, Skills). Do **not** use raw browser `<select>` for dynamic lists. |
| `OrgPickerModal` + `OrgPickerField` | `../components/ui` | **Every** place that picks one or more departments and/or employees (visibility scopes, KB access, skill distribution, model policies, offboarding handover, IM binding). Never render raw checkbox walls for departments/members. |
| `BrandIcon` + `detectModelBrand` / `detectChannelBrand` | `../components/ui` | Render real recognizable internet/ecosystem SVG logos for Feishu, DingTalk, WeCom, DeepSeek, OpenAI, Claude, Qwen, Gemini, Ollama, Zhipu, Moonshot, Docker, PostgreSQL, S3/RustFS, SearXNG, MCP. Never use identical generic green icons for distinct platforms. |
| `Switch` | `../components/ui` | **Every** boolean enable/disable setting row or toggle (security policies, sidebar modules, skill/agent/channel enablement). Never use raw HTML `<input type="checkbox">` as a setting toggle. |
| `ActionMenu` | `../components/ui` | Table rows with more than 2 actions MUST keep 1–2 primary buttons visible and place secondary/destructive actions inside `<ActionMenu />` (`⋯`) so names and cells never wrap awkwardly. |

## 3. Visual Craft & Anti-AI-Slop Standards

> **Mandatory Reference**: Follow [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) ("Serene Precision × Tactile Warmth" — Linear/Notion calm skeleton + LobeChat/Raycast/Coze tactile polish) for all colors, typography, elevation, spacing, icon squircles, button hierarchy (max 1 primary solid CTA per viewport), and page-by-page layouts.

1. **Generous Breathing Room & Scrollable Containers**:
   - Settings modal and configuration drawers MUST be spacious (`w-[95vw] max-w-[1380px] h-[90vh]` for Settings; `max-h-[88vh]` with scrollable body + sticky footer for config modals/drawers).
   - Every Settings content pane MUST fill the full width (`w-full`, adding `pr-10` to top header rows with right-aligned controls to clear the floating close button) — NEVER trap Settings tabs inside left-aligned narrow `max-w-3xl` / `max-w-4xl` boxes that leave blank whitespace on the right.
   - Never clip bottom action buttons (`保存` / `发布` / `确认`) inside fixed-height cards — always use `flex flex-col min-h-0` with `overflow-y-auto` body and a sticky `border-t` footer bar.
   - Never cram 3 full multi-input configuration forms side-by-side in 3 narrow columns (e.g., IM channel configs). Use a **Master Status Cards / Tab Switcher + Spacious 1-Platform Form Studio** pattern instead.
2. **Eliminate Visual Noise & Generic AI Tropes**:
   - Avoid spamming `Sparkles` (`✨`) icons on every card, row, and empty state — use domain-accurate icons or `<BrandIcon />`.
   - Keep filter bars to **one clean primary row** (keyword search + 1–2 key `SearchableSelect` filters + primary action); fold secondary/technical filters (IDs, boolean flags) behind a collapsible "高级筛选" toggle.
   - Keep text crisp and scannable: no redundant double headers, no walls of instructional paragraphs above every form (use collapsible guides or concise 1-line helper subtitles).
   - Ensure labels and numeric metrics on KPI/department cards NEVER mid-word wrap (e.g., `whitespace-nowrap` on labels and clean 2-row stacking when values are wide).
3. **Color & Surface Discipline**:
   - Crisp light canvas (`#FFFFFF` cards on `#F7F8FA` / `#FAFAFB` surfaces), subtle `1px` borders (`border-black/[0.08]` or `border-[#E5E7EB]`), primary brand accent `#0D9468` / `#0B7A56`, neutral ink `#18181B` / `#52525B` / `#8E95A2`.

## 4. Multilingual & i18n Standards (简体中文 / English / 日本語)

CorpDock ships with full trilingual UI support (`zh-CN`, `en`, `ja`) powered by `web/src/i18n/`:

1. **Mandatory 3-Locale Coverage for Every Future Feature**: Whenever you add new UI labels, headings, tabs, buttons, placeholders, tooltips, or status badges, you **MUST** add matching translations for all three locales (`zh-CN`, `en`, `ja`) in `web/src/i18n/coreMessages.ts` (for explicit `useI18n().t(...)` keys) and/or `web/src/i18n/locales/en.ts` & `web/src/i18n/locales/ja.ts` (for phrase & dynamic pattern dictionaries).
2. **Never Translate User Content**: User-authored documents, AI chat responses, code blocks, filenames, and Wiki Markdown bodies must remain in their original language — wrap rich content containers with `data-i18n-ignore="true"`.
3. **Layout Resilience & Parity Tests**: Keep `en` and `ja` labels concise so buttons/tabs never clip or wrap awkwardly at `1440×900`, and verify 100% key parity via `cd web && npm test` (`web/tests/i18n.test.ts`).

## 5. Verification Checklist Before Every Commit

1. Format & test backend + frontend: `gofmt -w server/ && make test && make build-web`
2. Rebuild & deploy locally: `docker compose up -d --build --wait server web`
3. Run full E2E smoke & health check: `make smoke && make doctor`
4. Visually inspect modified pages across `zh-CN`, `en`, and `ja` at `1440×900` in Chrome DevTools (verify 0 console errors/warnings, zero untranslated UI chrome, zero clipped buttons, clean pagination).
