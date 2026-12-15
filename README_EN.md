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
</p>

> **Stop pasting company secrets into personal ChatGPT / Codex accounts — and stop overpaying \$15k+/year for locked-in cloud enterprise AI seats.**
>
> **One modest 2–4 vCPU / 4–8 GB server + `docker compose up -d`** gives your team (<100 seats) a private enterprise AI Agent workbench in 3 minutes: **Feishu (Lark) + DingTalk + WeCom unified**, **any LLM provider + local Ollama**, **79% real-world KV-cache hit rate**, **10 pluggable Go interfaces**, and **100% on-premise data & secrets**.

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
| **Agent Control (HITL)** | Can run wild or edit files unguarded | Opaque step limits & context rules | API-only, weak office UX | **Universal HITL Cards (Inline Arg Edit) + Loop Guard + Lossless `/compact` ↔ `/uncompact`** |

---

## Key Differentiators

1. **Ultra-Lightweight, Runs Anywhere (No K8s)**: Single Go 1.26 binary (`40 MiB` idle, `8` goroutines) + full 6-container stack (`~730 MiB` total idle RAM). Benchmarked at **`2,861.9 req/s`** across 80 concurrent workers with `0 / 3,200` errors (`P99 73.6ms`).
2. **Real Cost Engineering (79% KV-Cache Hit Rate + Auto Model Downgrade)**: Static-first prompt assembly achieves **79% workspace-wide KV-cache hit rate** (up to **99%** per step, **84.6%** via the OpenAI gateway), paired with automatic downgrade to economy models at 80% monthly quota.
3. **Multi-LLM + 10 Pluggable Go Interfaces**: Connect any OpenAI-compatible provider or offline **Ollama / vLLM** with automatic failover. Swap any layer via clean Go interfaces in [`interfaces.go`](./server/internal/core/interfaces.go): PG17 `pgvector` ↔ **LightRAG / RAGFlow**, 8-engine DocParser ↔ **MinerU / PaddleOCR-VL**, local **RustFS** ↔ **AWS S3 / Aliyun OSS / Cloudflare R2**.
4. **Production Agent Runtime (Universal HITL + Loop Guard + 3-Tier Context)**:
   - **Universal HITL Confirmation**: Pause-and-confirm cards for individual **`SKILL.md` skills** (preserved on ZIP import), **built-in write tools**, and **external MCP connectors** — with inline JSON argument editing, session-scoped trust, rejection with re-plan guidance, and atomic PostgreSQL CAS concurrency protection.
   - **Loop Control & Context Self-Healing**: Configurable 2–30 max steps, 3 SMB scenario presets, canonical JSON loop-breaking, soft-landing wrap-up, `/compact` ↔ **lossless `/uncompact`**, compaction-proof `/pin` rules across Web & IM, and Tool #34 **`delegate_subagent`** (isolated read-only sub-agents with exact token/KV-cache billing rollup).
5. **Verified `v0.1.214` Quality Baseline**: Full **Ant Design v6 + `@ant-design/x`** enterprise UI console, **236 / 236** zero-residue E2E smoke checks, **131 / 131** native frontend unit tests, full Go `-race` suite, **132 PG17 active indexes**, and verified `backup.sh` + `restore.sh --dry-run` across 263 DB objects.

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
