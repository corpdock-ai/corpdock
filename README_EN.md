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
  <a href="./CHANGELOG.md"><img alt="Release" src="https://img.shields.io/badge/release-v0.1.172-0d9468?style=flat-square&labelColor=18181b"></a>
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
