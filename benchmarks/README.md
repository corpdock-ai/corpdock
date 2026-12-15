# CorpDock 内置自动化评测与 A/B 对比套件 (`benchmarks/`)

本目录为 CorpDock 仓库自带的标准化评测框架，支持一行命令直接对本地或远端 CorpDock 服务进行 RAG 检索、端到端问答、复杂图文/公式 PDF 解析、以及 Embedding/Rerank/Chat 模型切换后的量化 A/B 对比，并自动将每次评测结果持久化到 PostgreSQL (`benchmark_runs` 表)。

## 快速开始

```bash
# 1. 查看全部已注册的 20 套评测集
python3 benchmarks/runner.py --list

# 2. 使用当前默认 Embedding（如 BAAI/bge-m3）运行 7 套核心基准（混合检索 + 重排）
python3 benchmarks/runner.py --suite core --mode retrieval --label hybrid-bge-m3

# 3. 纯向量检索 A/B 对比（剥离 BM25/Rerank 干扰，真实对比两个 Embedding 模型）
python3 benchmarks/runner.py --suite core --retrieval-mode vector --rerank-mode off \
  --embedding-model-id text-embedding-3-small --label vec-openai-small
python3 benchmarks/runner.py --suite core --retrieval-mode vector --rerank-mode off \
  --embedding-model-id BAAI/bge-m3 --label vec-bge-m3

# 4. 对比两次评测（直接读取 PostgreSQL benchmark_runs 历史库）
python3 benchmarks/compare.py --base-label vec-openai-small --target-label vec-bge-m3
python3 benchmarks/compare.py --summary

# 5. 下载并压测大型带公式/架构图/复杂表格 PDF 评测集（不进 Git，缓存在 benchmarks/.cache/）
python3 benchmarks/download_complex_pdfs.py
python3 benchmarks/runner.py --suite complex_pdf_formulas --parser-engine mineru_cloud --mode e2e
```

## 目录说明

- `registry.json`：20 套评测集总档案（含 7 套内置文本/表格/多跳/拒答精选集 + 2 套大型复杂 PDF 评测集 + 11 套大规模外部基准元数据）。
- `datasets/`：轻量化标准 JSON 评测集（可直接入库 Git 复现）。
- `runner.py`：统一执行引擎（建临时知识库 → 上传文档/PDF → 检索或流式问答 → 评分 → 写入 `POST /api/v1/benchmarks/runs` → 自动清理）。
- `compare.py`：历史对比 CLI（对接 `GET /api/v1/benchmarks/compare` 与 `/summary`）。
- `download_complex_pdfs.py`：自动拉取公开大型带公式/图表/多栏 PDF 到 `.cache/`（已被 `.gitignore` 忽略）。
