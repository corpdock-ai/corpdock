<p align="center">
  <a href="https://github.com/corpdock-ai/corpdock">
    <img src="./docs/images/readme/hero-cn.svg" alt="CorpDock — Lightweight Open-Source Self-Hosted Enterprise AI Agent Workbench with 10 Pluggable Interfaces, Multi-LLM Support, 79% KV-Cache Hit Rate, Offline Docker Sandbox, and Feishu/DingTalk/WeCom Integration" width="100%">
  </a>
</p>

<h1 align="center">CorpDock — Lightweight Open-Source Enterprise AI Agent Workbench</h1>

<p align="center">
  <a href="./README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://github.com/corpdock-ai/corpdock/releases/tag/v0.1.214"><img alt="Release" src="https://img.shields.io/badge/release-v0.1.214-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/corpdock-ai/corpdock/ci.yml?style=flat-square&label=CI&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/corpdock-ai/corpdock?style=flat-square&labelColor=18181b&color=0d9468"></a>
  <br/>
  <a href="https://go.dev"><img alt="Go" src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&labelColor=18181b&logo=go&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React" src="https://img.shields.io/badge/React-19%20%2B%20AntD%20v6-61DAFB?style=flat-square&labelColor=18181b&logo=react&logoColor=white"></a>
  <a href="https://www.postgresql.org"><img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-17%20%2B%20pgvector-336791?style=flat-square&labelColor=18181b&logo=postgresql&logoColor=white"></a>
  <a href="#quick-start"><img alt="Footprint" src="https://img.shields.io/badge/6--container%20idle-730%20MiB-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="#verified-rag--agent-benchmarks-40-built-in-suites--7900-evaluated-cases"><img alt="PDF E2E" src="https://img.shields.io/badge/14%20Complex%20PDF%20E2E-95.3%25%20(10%2F14%20100%25)-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="#verified-rag--agent-benchmarks-40-built-in-suites--7900-evaluated-cases"><img alt="Benchmarks" src="https://img.shields.io/badge/Benchmarks-40%20Suites%20%C2%B7%202641%20Cases-0d9468?style=flat-square&labelColor=18181b"></a>
</p>

> **Stop pasting company secrets into personal ChatGPT / Codex accounts — and stop overpaying \$15k+/year for locked-in cloud enterprise AI seats.**
>
> **One modest 2–4 vCPU / 4–8 GB server + `docker compose up -d`** gives your team (<100 seats) a private enterprise AI Agent workbench in 3 minutes: **Feishu (Lark) + DingTalk + WeCom unified**, **Built-in RBAC MCP Server (`/api/v1/mcp`)**, **95.3% full E2E across 14 complex multimodal PDF suites (10/14 at 100%)**, **79% real-world KV-cache hit rate**, **10 pluggable Go interfaces**, and **100% on-premise data & secrets**.

---

## Why Companies Need a Private Enterprise AI Agent (Not Personal AI or Locked-In SaaS)

| Dimension | Personal AI & Single-User Agents<br/><sub>(ChatGPT / Codex / Personal OSS)</sub> | Commercial Cloud Enterprise SaaS<br/><sub>(Closed Per-Seat Suites)</sub> | Heavy K8s Enterprise Platforms<br/><sub>(Cluster-First Stacks)</sub> | **CorpDock Open-Source Enterprise**<br/><sub>(Apache-2.0 · Self-Hosted)</sub> |
| --- | --- | --- | --- | --- |
| **50-Seat Annual Cost** | ~\$10k+/yr across scattered seats, zero governance | **\$15k–\$20k+/yr** + extra credit packs | Free software, heavy infra & DevOps cost | **BYOK API + 79% KV-cache savings (~1/10th the cost)** |
| **Hardware & Setup** | Personal laptop only, no team collaboration | Cloud-only, vendor lock-in | Requires K8s + 16C32G+ | **Single-host 2C4G/4C8G · Docker Compose in 3 min (~730 MiB idle)** |
| **Data Privacy & Secrets** | Sensitive docs sent to public clouds | Policies & API keys hosted off-premise | Private, but high ops burden | **100% On-Prem · AES-256-GCM Vault · Offline Zero-Secret Sandbox** |
| **Multi-IM Collaboration** | No enterprise group chat integration | Locked to a single IM ecosystem | Weak Feishu / DingTalk / WeCom support | **Feishu (Lark) + DingTalk + WeCom + Web unified on one brain** |
| **RBAC & Offboarding** | No dept isolation; departing staff take prompts/knowledge | Tied to one vendor directory | Complex manual ACL setup | **3-Tier RBAC + SQL Dept Isolation + 1-Click Offboarding & Handover** |
| **LLM Vendor Freedom** | Tied to 1 vendor or manual scripts | Pushes vendor's proprietary models | Config restarts required | **DeepSeek / Qwen / GLM / Kimi / OpenAI / Claude / Gemini / Local Ollama + Failover** |
| **Pluggable Ecosystem** | Not pluggable | Black-box, cannot swap engines | Tightly coupled | **10 Pluggable Go Interfaces (RAG, Parser, Reranker, S3/OSS, Sandbox, IM)** |
| **Agent Control (HITL)** | Can run wild or edit files unguarded | Opaque step limits & context rules | API-only, weak office UX | **5 Execution Modes (`Ask / Plan / Confirm / Auto / Full`) + Universal HITL + Loop Guard + `/compact` ↔ `/uncompact`** |

---

## Verified RAG & Agent Benchmarks (40 Built-in Suites · 7,900 Evaluated Cases)

> **100% real-stack, database-persisted benchmarks** executed end-to-end on the live 6-container Docker stack (`PG17 pgvector` + `BAAI/bge-m3` + `BAAI/bge-reranker-v2-m3` + live Eino Agent streaming), reproducible in one command via [`benchmarks/runner.py`](./benchmarks/runner.py).

| Benchmark Dimension | Verified Score | Real-World Workload & Baseline Context |
| --- | --- | --- |
| **14/14 Complex Multimodal PDF E2E** | **95.3% (205 / 215) · 10/14 at 100.0%** | SEC 10-K (4,192 chunks), 82.7MB/560-img mega PDF, 196p formula book, 112p pure-image PPT |
| **XL-Scale Retrieval & Haystack** | **9/9 XL Suites Recall@5 = 100.0%** | 500-doc haystack E2E **100%** · 300-doc bilingual E2E **100%** · ConvFinQA **200/200 (MRR 99.4%)** |
| **Academic & Adversarial Stress** | **SciFact 91.5% · Adversarial 100%** | SciFact beats standard open-source RAG baselines (72%–82%) by **+9.5–19.5 pp** |
| **Concurrency, Security & Fusion** | **37.6 QPS · 246/246 Soak · 0 Leaks** | 500 docs ingested in 7.64s (65.5 docs/s) · Dept IDOR **17/17 PASS** · RAG+MCP+Web 3-Way **4/4** |

### Multimodal Complex PDF Full-Pipeline E2E Highlights

| Public Complex PDF Suite | Document Scale | Full Agent E2E PASS | Recall@5 | Avg Latency |
| --- | --- | --- | --- | --- |
| `complex_pdf_financebench_10k` | SEC Form 10-K (9.4 MB / **4,192 chunks**) | **100.0% (14/14)** | 100.0% | 22.0s |
| `complex_pdf_mega_44mb` | Mega Multimodal PDF (**82.7 MB / 560 images**) | **100.0% (12/12)** | 100.0% | 33.2s |
| `complex_pdf_cn_report` | 196-page Formula Textbook (*Pumpkin Book*) | **100.0% (16/16)** | 100.0% | 38.1s |
| `complex_pdf_enterprise_manuals` | 256-page Enterprise Operations Manuals (22 MB) | **100.0% (12/12)** | 100.0% | 11.8s |
| `complex_pdf_tech_specs` | DeepSeek-R1 86p Tech Report + Docling Paper | **100.0% (14/14)** | 100.0% | 11.2s |
| `complex_pdf_rag_surveys` | Self-RAG + RAPTOR Academic Surveys | **100.0% (14/14)** | 100.0% | 10.2s |
| `complex_pdf_graphrag_qwen` | Microsoft GraphRAG + Qwen Papers (8.6 MB) | **100.0% (12/12)** | 100.0% | 9.6s |
| `complex_pdf_formulas` | 24 MB / **279 Formula & Chart Images** | **95.8% (23/24)** | 95.5% | 12.9s |
| `complex_pdf_visual_slidedecks` | **112 Pure-Image PPT Slides** (VLM Vision) | **93.3% (14/15)** | 100.0% | 13.7s |

```bash
# Reproduce any of the 40 built-in open-source suites (3,212 docs · 2,641 cases) locally:
python3 benchmarks/runner.py --list
python3 benchmarks/runner.py --suite complex_pdf_financebench_10k,enterprise_haystack_500_xl --mode e2e --label my-baseline
```

---

## Key Differentiators

1. **Ultra-Lightweight, Runs Anywhere (No K8s)**: Single Go 1.26 binary (`40 MiB` idle, `8` goroutines) + full 6-container stack (`~730 MiB` total idle RAM). Benchmarked at **`2,861.9 req/s`** across 80 concurrent workers with `0 / 3,200` errors (`P99 73.6ms`).
2. **Real Cost Engineering (79% KV-Cache Hit Rate + Auto Model Downgrade)**: Static-first prompt assembly achieves **79% workspace-wide KV-cache hit rate** (up to **99%** per step, **84.6%** via the OpenAI gateway), paired with automatic downgrade to economy models at 80% monthly quota.
3. **Multi-LLM + 10 Pluggable Go Interfaces**: Connect any OpenAI-compatible provider or offline **Ollama / vLLM** with automatic failover. Swap any layer via clean Go interfaces in [`interfaces.go`](./server/internal/core/interfaces.go): PG17 `pgvector` ↔ **LightRAG / RAGFlow**, 8-engine DocParser ↔ **MinerU / PaddleOCR-VL**, local **RustFS** ↔ **AWS S3 / Aliyun OSS / Cloudflare R2**.
4. **Production Agent Runtime (Universal HITL + Loop Guard + 3-Tier Context)**:
   - **Universal HITL Confirmation**: Pause-and-confirm cards for individual **`SKILL.md` skills** (preserved on ZIP import), **built-in write tools**, and **external MCP connectors** — with inline JSON argument editing, session-scoped trust, rejection with re-plan guidance, and atomic PostgreSQL CAS concurrency protection.
   - **Loop Control & Context Self-Healing**: Configurable 2–30 max steps, 3 SMB scenario presets, canonical JSON loop-breaking, soft-landing wrap-up, `/compact` ↔ **lossless `/uncompact`**, compaction-proof `/pin` rules across Web & IM, and Tool #34 **`delegate_subagent`** (isolated read-only sub-agents with exact token/KV-cache billing rollup).
5. **Built-in RBAC MCP Server + Verified Quality Baseline**: Exposes workspace KBs & Wiki over Streamable HTTP JSON-RPC 2.0 (`POST /api/v1/mcp`) for Cursor / Claude Code / Dify with department isolation; full **Ant Design v6 + `@ant-design/x`** enterprise UI (with voice dictation, `⌘K` passage highlight jump, session branching & zero-downtime reparse), **236 / 236** zero-residue E2E smoke checks, **143 / 143** native frontend unit tests, full Go `-race` suite, **129+ PG17 active indexes**, and verified `backup.sh` + `restore.sh --dry-run` across 263 DB objects.

---

## Live `v0.1.214` Screenshots

<p align="center">
  <a href="./docs/images/readme/spotlight-home.webp"><img src="./docs/images/readme/spotlight-home.webp" alt="CorpDock v0.1.214 Clean Enterprise Workspace with Multi-LLM Switcher and 4 Permission Modes" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-chat.webp"><img src="./docs/images/readme/spotlight-chat.webp" alt="CorpDock Grounded Q&A with Context Window Gauge and 88% KV-Cache Reply Inspector" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-traces.webp"><img src="./docs/images/readme/spotlight-traces.webp" alt="CorpDock Trace Waterfall with Per-Step 99% KV-Cache Badges and Zero-Secret Session Debug Bundle" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-drivers.webp"><img src="./docs/images/readme/spotlight-drivers.webp" alt="CorpDock 10 Pluggable Go Drivers, 6-Container Status, and PostgreSQL 17 129 Active Indexes" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-runtime.webp"><img src="./docs/images/readme/spotlight-runtime.webp" alt="CorpDock Agent Runtime & Context Guardrails with SMB Scenario Presets and Static Prefix Budget" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-runtime-metrics.webp"><img src="./docs/images/readme/spotlight-runtime-metrics.webp" alt="CorpDock Per-Agent Loop Depth, HITL Confirmation, and 83% KV-Cache Telemetry" width="100%"></a>
</p>

---

## Quick Start

```bash
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env
docker build -t corpdock/sandbox:latest ./sandbox
make up          # or: docker compose up -d --build
```

Open **[http://localhost:3000](http://localhost:3000)** → **Settings → Models** to add your API key (DeepSeek, Qwen, OpenAI, Claude, Gemini, or local Ollama). Run `make doctor` for a full health & readiness check, or `make smoke` for all **236** zero-residue E2E & security tests.

For full architecture, 34 built-in tools, API reference, and pluggable driver guides, see [ARCHITECTURE.md](./ARCHITECTURE.md), [docs/TOOLS.md](./docs/TOOLS.md), [docs/API.md](./docs/API.md), and the [Chinese README](./README.md).

## `corpdock-ai` Open Source Ecosystem

- **[CorpDock (企坞)](https://github.com/corpdock-ai/corpdock)** — Lightweight self-hosted enterprise AI Agent workbench (`Go 1.26` · `React 19` · `pgvector` · `Docker Sandbox` · `MCP`)
- **[DockBridge (坞桥)](https://github.com/corpdock-ai/dockbridge)** — 100% open-source, zero-hook Android Accessibility IM Gateway (`Native Kotlin` · `Go WebSocket Hub` · `WeCom`)
- **[tencent-fde-tccp-prep](https://github.com/corpdock-ai/tencent-fde-tccp-prep)** — Open-source exam prep & mock testing platform for Tencent Cloud FDE / TCCP AI Certification (`React` · `Node.js 22` · `SQLite`)

## License

Released under the [Apache License 2.0](./LICENSE) — free for self-hosting, customization, and commercial use.
