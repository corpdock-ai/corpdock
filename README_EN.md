<p align="center">
  <a href="https://github.com/corpdock-ai/corpdock">
    <img src="./docs/images/readme/hero-cn.svg" alt="CorpDock — Open-Source Self-Hosted Enterprise AI Agent Workbench with RAG, Offline Docker Sandbox, MCP, and Feishu/DingTalk/WeCom Integration" width="100%">
  </a>
</p>

<h1 align="center">CorpDock — Open-Source Self-Hosted Enterprise AI Agent Workbench</h1>

<p align="center">
  <a href="./README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="./CHANGELOG.md"><img alt="Release" src="https://img.shields.io/badge/release-v0.1.200-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-0d9468?style=flat-square&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/corpdock-ai/corpdock/ci.yml?style=flat-square&label=CI&labelColor=18181b"></a>
  <a href="https://github.com/corpdock-ai/corpdock/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/corpdock-ai/corpdock?style=flat-square&labelColor=18181b&color=0d9468"></a>
  <br/>
  <a href="https://go.dev"><img alt="Go" src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&labelColor=18181b&logo=go&logoColor=white"></a>
  <a href="https://react.dev"><img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&labelColor=18181b&logo=react&logoColor=white"></a>
  <a href="https://www.postgresql.org"><img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-17%20%2B%20pgvector-336791?style=flat-square&labelColor=18181b&logo=postgresql&logoColor=white"></a>
</p>

## Overview

**[CorpDock (企坞)](https://github.com/corpdock-ai/corpdock)** is an **open-source, self-hosted enterprise AI Agent workbench** purpose-built for SMBs and growing teams (<100 seats). It unifies scattered company knowledge, autonomous agent execution, collaborative team docs, and native **Feishu (Lark) / DingTalk / WeCom (WeWork)** group chats into a single lightweight Docker Compose deployment — while keeping strict data isolation, RBAC permissions, and budget guardrails completely under your control.

## Why CorpDock?

- **Brain Outside, Sandbox Inside**: Enterprise secrets, department-level RBAC, human-in-the-loop approvals, and monthly token budget circuit-breakers stay inside the trusted **Go 1.26 control plane**. Data analysis, charting, and Office/PDF generation execute inside **offline, zero-secret Docker sandboxes** with automatic idle reclamation.
- **Enterprise Hybrid RAG with Source Citations**: Parses PDF, Word, Excel, PowerPoint, images, Markdown, and structured FAQs with parent-child chunking, `PostgreSQL 17 + pgvector` hybrid retrieval, reranking, and exact citation linking — enforced by hard department isolation.
- **33+ Built-in Tools, `MCP` & `SKILL.md`**: Import standardized team SOP skills (`SKILL.md`), connect external ERP/CRM APIs via standard **Model Context Protocol (MCP)**, query read-only enterprise SQL databases, and require human approval before high-risk write operations.
- **Unified Multi-IM + Web Experience**: One backend simultaneously powers **Feishu / Lark, DingTalk, WeCom, and a responsive React 19 Web workspace**. Offboarding an employee revokes access across every channel with one click.
- **Model-Agnostic & Single-Host Ready**: Works with any OpenAI-compatible LLM (DeepSeek, Qwen, GLM, Kimi, OpenAI, local Ollama). No Kubernetes required — deploy the full 6-container stack on a single **4 vCPU / 8 GB RAM** server in 3 minutes via `docker compose up -d`.

## What's New in `v0.1.200`

- **Enterprise Governance & Zero-Trust Hardening**: Zero-trust JWT `token_version` instant revocation, Knowledge Base × Department RBAC Permission Audit Matrix (with CSV export), 7-day security anomaly radar, auditable Approvals SLA export (CSV/JSON), 6-pillar Production Readiness Scorecard (`make doctor`), 7-signal prioritized Notification Center, and 123 automated 3-role RBAC route assertions.
- **Zero-Grafana Telemetry & Fleet Health**: Built-in live runtime telemetry with one-click zero-secret config snapshot export, Model Pool failover readiness & 5–100 seat SMB cost calculator, concurrent MCP Connector health sweep, Skill Registry batch security re-scan, native Feishu WebSocket & DingTalk Stream long-connection runners, and monthly billing forecast briefs.
- **Verified Production Benchmarks**: **2,740 – 3,364 req/s** at 80 concurrency across 4,000 mixed requests (**0 errors**, P50 `14.1ms`, zero goroutine or DB pool leak), **707–855 MiB** total 6-container RAM, **215 / 215** zero-residue E2E smoke checks (`0.87s`), and **86 / 86** frontend unit tests.

<p align="center">
  <a href="./docs/images/readme/spotlight-kb-matrix.webp"><img src="./docs/images/readme/spotlight-kb-matrix.webp" alt="CorpDock Knowledge Base x Department RBAC Permission Matrix" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-models.webp"><img src="./docs/images/readme/spotlight-models.webp" alt="CorpDock Model Failover Readiness and SMB Cost Estimator" width="100%"></a>
</p>
<p align="center">
  <a href="./docs/images/readme/spotlight-telemetry.webp"><img src="./docs/images/readme/spotlight-telemetry.webp" alt="CorpDock Zero-Grafana System Telemetry and Config Snapshot" width="100%"></a>
</p>

## Quick Start

```bash
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env
# Edit .env to set your LLM API key / base URL and admin credentials
docker compose up -d
```

For full architecture details, channel integrations (Feishu / DingTalk / WeCom), and development guides, see [ARCHITECTURE.md](./ARCHITECTURE.md) and the full [Chinese Documentation](./README.md).

## `corpdock-ai` Open Source Ecosystem

- **[CorpDock (企坞)](https://github.com/corpdock-ai/corpdock)** — Self-hosted enterprise AI Agent workbench (`Go` · `React 19` · `pgvector` · `Docker Sandbox` · `MCP`)
- **[DockBridge (坞桥)](https://github.com/corpdock-ai/dockbridge)** — 100% open-source, zero-hook Android Accessibility IM Gateway (`Native Kotlin` · `Go WebSocket Hub` · `WeCom`)
- **[tencent-fde-tccp-prep](https://github.com/corpdock-ai/tencent-fde-tccp-prep)** — Open-source exam prep & mock testing platform for Tencent Cloud FDE / TCCP AI Certification (`React` · `Node.js 22` · `SQLite`)

## License

Released under the [Apache License 2.0](./LICENSE) — free for self-hosting, customization, and commercial use.
