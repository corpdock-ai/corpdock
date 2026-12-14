# CorpDock（企坞）Unified Design System Specification

> **Design North Star — "Serene Precision × Tactile Warmth"**
>
> CorpDock combines the **calm architectural rigor of Linear & Notion** (pure light canvases, hairline dividers, sharp typographic hierarchy, grouped navigation, one primary CTA per viewport) with the **tactile consumer-AI polish of LobeChat, Raycast, and Coze** (soft-tinted icon squircles, delicate hover elevation, visual anchors like execution sparklines and rich previews, real ecosystem logos).
>
> **Scope**: Every page, modal, drawer, table, card, and component inside `web/src/` MUST follow this document. Referenced and enforced by `AGENTS.md`.
>
> **Target Device (PC / Desktop Only)**: CorpDock is designed exclusively for **PC / Desktop browsers** (`≥ 1280px`, primary design & QA baseline `1440×900`). Mobile / phone layout adaptation is **explicitly out of scope** — do not compromise desktop layout clarity, single-row toolbars, or split-pane workspaces for mobile viewports.

---

## 1. Core Aesthetic Tenets (The 7 Non-Negotiable Laws)

1. **95% Calm Neutral, 5% Confident Brand Accent**:
   - The workspace is an everyday productivity canvas, not a marketing landing page.
   - Keep 95% of pixels in crisp pure white (`#FFFFFF`), whisper-light slate (`#F8F9FB` / `#FAFAFB`), and warm zinc inks (`#18181B`, `#52525B`, `#8E95A2`).
   - Reserve CorpDock Emerald (`#0D9468` / `#0B7A56`) strictly for **primary actions, active states, and healthy live indicators**.
2. **One Primary Solid Button Per Viewport (The Squint Test)**:
   - Squint at any screen: you should see **at most ONE** solid `#0D9468` CTA button (e.g., `+ 新建助手`, `+ 新建知识库`, `+ 新建定时任务`).
   - Secondary actions inside cards, toolbars, and starter kits MUST use **subtle neutral outline** (`border-black/[0.08] bg-white hover:border-black/[0.16] hover:bg-[#FAFAFB]`) or **soft ghost tint** (`bg-[#F4F5F7] hover:bg-[#EAECEF]`) or **hover-revealed arrow pills** — NEVER plaster 4 solid green bricks across a card grid.
3. **Kill Card-in-Card Nesting ("Anti-Matryoshka Rule")**:
   - Never stack `gray page → white bordered card → inner bordered sub-card → 5 bordered pills`.
   - Use **generous whitespace (`gap-5` / `gap-6`), typographic contrast (`20px bold` vs `13px regular` vs `11.5px muted`), and borderless subtle fills (`bg-[#F7F8FA]`)** to group related items instead of drawing redundant 1px boxes everywhere.
4. **Full-Width Respect & Intentional Reading Measures**:
   - **Operational & Governance pages** (App Hub, Knowledge Base, Agents, Files, Automations, Toolbox, Billing, Org, Traces, Security, Settings panels): MUST fill the full available width cleanly (`w-full max-w-[1440px] mx-auto` for top-level pages; `w-full` with `pr-10` top-right header clearance inside `SettingsModal`). NEVER trap settings panels inside left-aligned `max-w-3xl` / `max-w-4xl` boxes.
   - **Long-form Reading Surfaces ONLY** (Chat message stream `max-w-[780px]`, Wiki editorial body `max-w-[820px]`) keep comfortable reading line lengths (`65–80ch`) centered horizontally.
5. **Tactile Icon Squircles & Real Brand Logos**:
   - Give every Agent, Skill, Pack, File Type, and Platform card a recognizable **soft-tinted squircle** (`h-10 w-10 rounded-xl` with 8–12% tint background + saturated 18px icon, or `<BrandIcon />` for Feishu/DingTalk/WeCom/DeepSeek/OpenAI/Claude/Ollama/Docker/PG/S3/MCP).
   - Never spam generic `Sparkles` (`✨`) icons across unrelated cards.
6. **Visual Anchors Over Raw Tables**:
   - Replace monotonous text tables with scannable visual signifiers:
     - **Automations**: pulsing status dot + human schedule + **7-day mini execution sparkline bars** (emerald/rose).
     - **Files / Artifacts**: visual thumbnail preview grid toggle + crisp file-type badge + right slide-over preview drawer.
     - **Knowledge Base**: single-row serene breadcrumb + 4-pill switcher (`文档 / Wiki / 图谱 / 画廊`) + visual magazine gallery.
     - **Toolbox (Skills / Connectors / Commands)**: Raycast-style clean store cards with real logos + right-aligned `<Switch />`.
7. **Zero Visual Clutter & Trilingual Resilience (`zh-CN / en / ja`)**:
   - **Maximum 3 metadata items per card** (Title + 1–2 line summary + concise single-row footer metric). Never dump raw UUIDs, full prompt text, or 6+ colored badges onto overview cards.
   - Every label, pill, tab, and button must remain single-line and unclipped across **Simplified Chinese, English, and Japanese** at `1440×900` (`whitespace-nowrap` on pills/tabs/KPI labels, graceful `truncate` on variable titles).

---

## 2. Design Tokens (`web/src/index.css`)

### 2.1 Color System

| Role | Token / Value | Usage |
| :--- | :--- | :--- |
| Primary Brand | `--brand-primary: #0D9468` | Single primary CTA per viewport, active switch, healthy pulse |
| Brand Hover | `--brand-hover: #0A7C57` | Primary button hover |
| Brand Ink | `--brand-ink: #0B7A56` | Active nav text, subtle brand links, active pill text |
| Brand Soft Fill | `--brand-soft: #EEF7F3` | Active sidebar pill, soft status badge, subtle selection |
| Brand Whisper | `--brand-tint: #F6FBF9` | Highlighted summary banner, subtle callout fill |
| Page Canvas | `--surface-canvas: #FFFFFF` | Primary cards, modals, pure editorial Wiki/Chat canvas |
| App Shell / Rail | `--surface-rail: #FAFAFB` | Left navigation sidebar, tree rails, subtle table headers |
| Subtle Surface | `--surface-subtle: #F7F8FA` | Page backdrop, segmented control tracks, input hover |
| Muted Fill | `--surface-muted: #F1F2F5` | Ghost button hover, subtle tag fills, skeleton loaders |
| Hairline Border | `--border-hairline: rgba(0, 0, 0, 0.07)` | Default card/section dividers (never heavy `#CBD5E1`) |
| Strong Border | `--border-strong: rgba(0, 0, 0, 0.14)` | Interactive hover borders, active inputs |
| Ink Primary | `--text-primary: #18181B` | Page titles, card titles, primary numbers |
| Ink Secondary | `--text-secondary: #52525B` | Descriptions, body text, secondary nav items |
| Ink Muted | `--text-muted: #8E95A2` | Timestamps, metadata captions, section eyebrows |

### 2.2 Semantic Accents (Soft-Tinted Icon Squircles & Status)

| Category | Soft Bg | Ink / Icon | Use Case |
| :--- | :--- | :--- | :--- |
| Emerald | `bg-[#ECFDF5]` | `text-[#059669]` | Healthy, Finance/Compliance, Active, Success |
| Blue | `bg-[#EFF6FF]` | `text-[#2563EB]` | Sales/Growth, Data/SQL, Info, Connectors |
| Violet | `bg-[#F5F3FF]` | `text-[#7C3AED]` | HR/Admin, Skills, Prompts, AI Reasoning |
| Amber | `bg-[#FFFBEB]` | `text-[#D97706]` | Pending Approval, Warnings, Cost/Quota Alert |
| Rose | `bg-[#FFF1F2]` | `text-[#E11D48]` | Failed Runs, High-Risk Blocked, Destructive |
| Slate | `bg-[#F4F4F5]` | `text-[#3F3F46]` | Engineering/R&D, Code, System Neutral |

### 2.3 Typography & Scale

| Level | Tailwind Classes | Usage |
| :--- | :--- | :--- |
| Page Title (`H1`) | `text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]` | Top page title (clean, confident, never oversized `text-3xl`) |
| Page Subtitle | `text-[13px] leading-relaxed text-[#71717A]` | Concise 1-line subtitle directly under H1 |
| Section Eyebrow | `text-[11px] font-semibold uppercase tracking-[0.04em] text-[#8E95A2]` | Sidebar groups, compact section labels |
| Section Title (`H2`) | `text-[14.5px] font-semibold tracking-[-0.01em] text-[#18181B]` | Distinct vertical sections within a page |
| Card Title (`H3`) | `text-[14px] font-semibold text-[#18181B]` | Agent, KB, Skill, Pack, File card headers |
| Body / Control | `text-[13px] text-[#3F3F46]` | Paragraphs, table cells, form labels |
| Caption / Meta | `text-[11.5px] text-[#8E95A2]` | Timestamps, counts, helper hints |
| Tabular Metrics | `tabular-nums font-semibold` | Every numeric KPI, credit balance, latency, percentage |

### 2.4 Elevation, Radius & Motion

- **Radius**: Cards `rounded-2xl` (`16px`), controls/buttons/inputs/pills `rounded-xl` (`12px`) or `rounded-lg` (`8px`), status dots & filter capsules `rounded-full`.
- **Elevation**:
  - Rest state: hairline border `border border-black/[0.07]` + ultra-subtle `shadow-[0_1px_2px_rgba(16,24,40,0.03)]`.
  - Hover state (interactive cards): `hover:border-black/[0.14] hover:shadow-[0_8px_24px_-12px_rgba(16,24,40,0.12)] hover:-translate-y-[1px] transition-all duration-150`.
  - Floating menus / modals: `shadow-[0_16px_40px_-12px_rgba(16,24,40,0.16)] border border-black/[0.08]`.

---

## 3. Component Primitives & Interaction Patterns

Always reuse shared primitives from `web/src/components/ui/`:

1. **Button Hierarchy (4 Tiers)**:
   - **Primary (max 1 per viewport)**: `h-9 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs hover:bg-[#0A7C57]`
   - **Secondary (outline)**: `h-9 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[13px] font-medium text-[#18181B] hover:border-black/[0.16] hover:bg-[#FAFAFB]`
   - **Soft / Subtle (in-card action)**: `h-8 rounded-lg bg-[#F4F5F7] px-3 text-[12.5px] font-medium text-[#27272A] hover:bg-[#E7E9EE]`
   - **Ghost (icon / tertiary)**: `h-8 rounded-lg px-2.5 text-[12.5px] text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]`
2. **Segmented Control / Pill Tabs** (Linear / Notion style):
   - Track: `inline-flex items-center gap-0.5 rounded-xl bg-[#F4F5F7] p-1`
   - Active tab: `rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]`
   - Inactive tab: `rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-[#6B7280] hover:text-[#18181B]`
3. **Single-Row Filter Toolbar**:
   - Left: pill category tabs or count summary.
   - Right: crisp search input (`h-9 rounded-xl border border-black/[0.08] bg-white`) + 1–2 `<SearchableSelect />` + single Primary CTA.
   - Never stack 3 stacked filter bars above a list.
4. **Mandatory Shared Controls**:
   - `<Pagination />` + `usePagination()` on every growing list/grid/table.
   - `<SearchableSelect />` for dynamic dropdowns.
   - `<OrgPickerModal />` / `<OrgPickerField />` for department/employee multi-select.
   - `<BrandIcon />` for models, IM platforms, storage, and infrastructure logos.
   - `<Switch />` for all boolean toggles.
   - `<ActionMenu />` (`⋯`) for secondary/destructive row actions.

---

## 4. Page-by-Page Blueprints (All Workspace Routes)

### 4.1 App Shell & Left Sidebar (`App.tsx`)
- **Structure**: Calm `#FAFAFB` rail (`w-[244px]`), hairline right border (`border-black/[0.06]`).
- **Top Brand Header**: Clean 28px squircle logo + brand wordmark + compact `⌘K` search icon + sidebar collapse icon.
- **Primary Action Pill**: Clean full-width `新对话` button (`bg-white border border-black/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-[#0D9468]/40 hover:text-[#0B7A56]`) right below header — distinct from regular nav links!
- **Grouped Navigation (2 Clean Visual Sections)**:
  - **工作台 (Workspace)**: `应用广场`, `知识库`, `团队文档`, `文件`
  - **构建与自动化 (Build & Auto)**: `助手管理`, `定时任务`, `工具箱` (NO cramped trailing 3 mini-badges on `工具箱`!)
- **Active Nav State**: Soft emerald pill `bg-[#EEF7F3] text-[#0B7A56] font-medium` with `16px` stroke icon (`strokeWidth={1.9}`); inactive `text-[#4B5563] hover:bg-black/[0.035] hover:text-[#18181B]`.
- **Recent Chats**: Subtle `最近对话` header with count + inline search filter + date-grouped single-line titles (`data-i18n-ignore="true"`).
- **Bottom User Bar**: Compact avatar + name + dept subtitle + settings gear, clean divider above.

### 4.2 App Hub (`EmployeePortalPage.tsx`) — *LobeChat Discover × Linear*
- **Hero Header**: Clean 1-row title + subtitle on left; subtle search + compact dept switcher + ghost `经营驾驶舱` shortcut on right.
- **Compact Personal Quota Bar**: Single sleek horizontal strip (thin 4px progress bar, tabular credits, subtle `申请提额` link — NOT a heavy thick boxed card).
- **Available Agents Grid**: 3-column LobeChat-style tactile white cards (`rounded-2xl`, soft-tinted 42px avatar squircle, star pin toggle, concise 1-line role summary, bottom row with session count + hover-revealed `开始对话 →` soft pill instead of full-width solid green brick).
- **Department Starter Packs**: 4-column refined cards with semantic top tint icon squircle (HR violet, Finance emerald, Sales blue, R&D slate), crisp 2-line scope, subtle outline/soft `一键启用` button (zero screaming solid green walls!).
- **Bottom 2-Column Discovery**: Hairline-divided `精选企业技能` + `团队快捷指令` cards with subtle hover elevation and crisp 1-click launch.

### 4.3 Knowledge Base (`KnowledgePage.tsx`, `KBGraphPanel.tsx`, `KBImageGalleryPanel.tsx`) — *Serene Editorial*
- **List View**: Clean 1-row header with single primary `+ 新建知识库` CTA, subtle secondary pills (`权限矩阵`, `知识盲区`, `检索配置`), single-row filter strip, spacious 3-column white cards with soft-tinted KB squircle, 2-line description, clean bottom scope/metric footer (max 3 tags).
- **Detail View**: Single-row breadcrumb (`知识库 › [Name] › [文档 | Wiki | 图谱 | 画廊]`) + `ⓘ` info popover + pure document table / embedded Wiki / full-bleed Graph / magazine-style Gallery.

### 4.4 Team Wiki (`WikiPage.tsx`) — *Notion × Lark Docs*
- **Pure Editorial Split**: Left `#FAFAFB` collapsible document tree (`264px`) with clean hover actions; right **100% pure white borderless reading/writing canvas** (`bg-white`) with centered `max-w-[820px]` prose measure.
- **Minimal Top Action Strip**: Single 44px hairline bar with breadcrumb on left and quiet icon/text actions (`编辑`, `版本对比`, `AI 补写`, `⋯`) on right — ZERO nested white boxes around the document!

### 4.5 Agents Studio (`AgentsWorkbench.tsx`) — *Dify Studio × Coze*
- **Gallery View**: Spacious 3-column tactile cards: 44px soft-tinted squircle avatar + version chip + live status dot, crisp 2-line description, clean single-row footer (`会话数 · 工具数 · 权限范围`) and hover actions (`进入对话`, `配置`, `⋯`). Only ONE primary `+ 新建助手` button in page header.
- **Detail View**: Clean top breadcrumb + 5-pill segmented tabs (`编排与调试 / 版本管理 / 渠道下发 / 接入配置 / 运行监控`) + full-width (`max-w-[1440px]`) spacious forms and live split preview.

### 4.6 Files / Artifacts Center (`AssetsPage.tsx`) — *Google Drive × Claude Artifacts*
- **Header & Storage Strip**: Clean 1-row title + compact 3-category pill summary (`办公报表 / 图表与网页 / 代码脚本`) + Grid/List view toggle + search + category filter.
- **Visual Grid & Crisp List**: Rich file-type squircle thumbnails (HTML/Excel/PDF/Chart/Python color-coded) in grid mode; clean hairline rows in list mode; clicking any artifact opens a smooth right-hand **Preview & Details Drawer** with instant download / add-to-KB / open-session actions.

### 4.7 Automations / Scheduled Tasks (`AutomationsPage.tsx`) — *Linear × Vercel Cron*
- **Compact Status Ribbon**: Subtle inline stat strip (`活跃任务 · 近 7 天成功率 · 累计推送`) without bulky multi-box KPI towers.
- **Hairline Task List**: Clean full-width bordered container (`rounded-2xl bg-white border border-black/[0.07] divide-y divide-black/[0.05]`), each row showing:
  - Pulsing emerald/gray status dot + Task name & target Agent
  - Natural-language Cron pill (e.g., `工作日 09:00`) + IM delivery channel `<BrandIcon />`
  - **7-Day Execution Sparkline** (mini emerald/rose vertical bars showing recent run health at a glance!)
  - Quick hover actions (`立即运行`, `<Switch />`, `日志`, `⋯`)
- **Slide-Over Log Drawer**: Click any task row to inspect execution history, latency, output summary, and CSV export.

### 4.8 Toolbox (`ToolboxPage.tsx` + `SkillsPage` / `ConnectorsPage` / `CommandsMemoryPage` / `DataSourcesPanel` / `EvalWorkbench`) — *Raycast Store*
- **Unified Segmented Top Bar**: Single calm `#FFFFFF` bar with pill segmented switcher (`技能市场 / 外部连接器 / 快捷指令 / 业务数据源 / 质量评测`).
- **Raycast-Style Cards**: Clean 3-column cards with recognizable squircle icon / `<BrandIcon />`, right-aligned `<Switch />` or subtle action pill, crisp 2-line summary, concise footer tag (risk level / department scope / call count), zero badge soup.

### 4.9 Chat Workbench (`AgentChatPanel.tsx` & `ChatWorkbench.tsx`) — *Claude × LobeChat*
- **Pure White Canvas**: Centered `max-w-[780px]` message flow with calm 44px top sub-bar (Agent selector + Model selector + Capabilities toggle).
- **Empty State**: Crisp brand mark + short warm greeting + 2×2 tactile suggestion cards (`rounded-xl border border-black/[0.07] bg-white hover:border-[#0D9468]/35 hover:bg-[#F6FBF9]/40`).
- **Floating Composer**: Soft rounded-2xl composer shell (`border-black/[0.1] shadow-[0_4px_20px_-8px_rgba(16,24,40,0.1)] focus-within:border-[#0D9468]/50`), tidy 2-tier bottom toolbar (attachments/KB/commands/web-search on left; mode pill + send button on right).

### 4.10 Settings Modal & Governance Panels (`SettingsModal.tsx` & Sub-Panels)
- **Full-Width Content Panes**: Every panel fills `w-full` cleanly (`pr-10` on top header rows with right-aligned buttons to clear the floating `×` button).
- **Consistent Section Grouping**: Left `#FAFAFB` rail with 5 crisp category groups; right pure white scrollable body with calm hairline cards, `<Switch />` toggles, `<Pagination />` tables, and `<OrgPickerField />` selectors.

---

## 5. Anti-Patterns Checklist (Reject Before Commit)

- ❌ More than 1 solid `#0D9468` primary button visible in a single viewport.
- ❌ Nested `border` inside `border` inside `border` (3+ nested boxes).
- ❌ Left-aligned narrow `max-w-3xl` / `max-w-4xl` settings panels leaving blank space on the right.
- ❌ Cramming 4+ colored badges onto a single overview card or table cell.
- ❌ Using raw `<input type="checkbox">` for settings toggles or raw `<select>` for dynamic lists.
- ❌ Untranslated Chinese UI chrome in `en` or `ja`, or mid-word text wrapping at `1440×900`.
