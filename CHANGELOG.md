# Changelog

All notable changes to **CorpDock（企坞）** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Planned (M1)
- PostgreSQL 17 (`pgvector`) full enterprise schema & auto-migrations
- Real `CloudWeGo Eino` autonomous Agent engine + AES-256-GCM BYOK model management
- Real `Docker SDK` persistent workspace sandbox (`uploads/` -> `outputs/`)
- Full-featured enterprise React workbench with clickable Tool-Call & Artifact inspector

## [0.1.0-alpha.1] - 2026-12-09

### Added
- Initialized Apache-2.0 monorepo (`server/` Go 1.26 + `web/` React 19 + `sandbox/` Python Office runtime)
- Defined 6 pluggable Go interfaces (`AgentEngine`, `SandboxRuntime`, `KnowledgeEngine`, `DocParser`, `EmbeddingProvider`, `ChannelAdapter`)
- Added `README.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, `docker-compose.yml`, and `Makefile`
- Added separated Nginx SSE proxy (`proxy_buffering off`) and initial dark enterprise workbench shell
