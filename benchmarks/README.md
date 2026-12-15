# CorpDock 内置自动化评测与 A/B 对比套件 (`benchmarks/`)

本目录为 CorpDock 仓库自带的标准化评测框架，支持一行命令直接对本地或远端 CorpDock 服务进行 RAG 检索、端到端问答、超大型复杂图文/公式 PDF 解析，以及 Embedding / Rerank / Chat / Parser 引擎切换后的量化 A/B 对比。每次评测都会自动写入 PostgreSQL 的 `benchmark_runs` 表，并可在前端「设置 → 效果评测 → RAG / Embedding 基准对比历史 (DB)」可视化查看对比矩阵与导出 Markdown 报告。

## 快速开始

```bash
# 1. 查看全部已注册的 24 套评测集（其中 13 套内置可直接运行）
make eval-list
# 或: python3 benchmarks/runner.py --list

# 2. 使用当前默认 Embedding（BAAI/bge-m3）运行 7 套核心基准（混合检索 + 重排）
make eval-core

# 3. 纯向量检索 A/B 对比（剥离 BM25/Rerank 干扰，真实衡量不同 Embedding 模型）
python3 benchmarks/runner.py --suite core --retrieval-mode vector --rerank-mode off \
  --embedding-model-id text-embedding-3-small --label vec-openai-small
python3 benchmarks/runner.py --suite core --retrieval-mode vector --rerank-mode off \
  --embedding-model-id BAAI/bge-m3 --label vec-bge-m3

# 4. 对比两次评测（直接读取 PostgreSQL benchmark_runs 历史库）
make eval-compare
python3 benchmarks/compare.py --base-label vec-openai-small --target-label vec-bge-m3

# 5. 下载并压测大型复杂 PDF 评测集（共 12 份公开 PDF，150+ MB，缓存于 .cache/ 不入 Git）
make eval-download-pdfs
# 5a. 中文 196 页高密数学公式书（《南瓜书》）走 MinerU Cloud 端到端评测
python3 benchmarks/runner.py --suite complex_pdf_cn_report --parser-engine mineru_cloud --mode e2e
# 5b. 43.55 MB / 166 页 GPT-4V + 24.07 MB Chameleon 巨型多模态 PDF 压测
python3 benchmarks/runner.py --suite complex_pdf_mega_44mb --mode e2e
# 5c. ThinkPad 140 页手册 + Pew STEM 116 页研报 + 小米手机手册 (45.7 MB)
python3 benchmarks/runner.py --suite complex_pdf_enterprise_manuals --mode e2e
```

## 内置可运行评测集一览（13 套）

- **7 套核心 RAG 基准 (`--suite core`)**：`cmrc2018_zh`、`drcd_zh`、`rgb_zh_fact`、`webqa_zh`、`tatqa_table`、`hotpotqa_multihop`、`squad_v2_refusal`（覆盖中英阅读理解、繁简跨语料、表格数值推理、多跳推理、事实拒答）。
- **6 套大型复杂 PDF 多模态基准**：
  - `complex_pdf_formulas`（24 MB · 181 页，含 MMMU 117 页 447 图与 DeepSeek-R1 / Attention 公式论文）
  - `complex_pdf_cn_report`（3.74 MB · 196 页，中文高密公式书《南瓜书》）
  - `complex_pdf_mineru_lab`（7.5 MB · 64 页，DeepSeek-R1 + Attention + Bilibili 财报演示文稿，适合对比 `builtin` vs `mineru_cloud`）
  - `complex_pdf_mineru_heavy`（37.3 MB，24.07 MB Chameleon + 9.35 MB MIMIC-IT + 3.85 MB Earlybird 图表 PPT，压测大文件 MinerU Cloud 链路）
  - `complex_pdf_mega_44mb`（80.8 MB 含 43.55 MB / 166 页 / 309 图 GPT-4V 与 24.07 MB Chameleon 论文）
  - `complex_pdf_enterprise_manuals`（45.7 MB · 300+ 页，ThinkPad T480 硬件手册 + Pew STEM 116 页图表报告 + Mi Phone 手册）

## 目录说明

- `registry.json`：24 套评测集总档案（13 套本地内置可直接运行 + 11 套大规模外部基准元数据）。
- `datasets/`：轻量化标准 JSON 评测集（已入库 Git，方便随时复现回归）。
- `runner.py`：统一执行引擎（自动建临时知识库 → 上传文档/PDF → 检索或流式问答 → 评分 → 写入 `POST /api/v1/benchmarks/runs` → 自动清理临时知识库）。
- `compare.py`：CLI 历史对比工具（对接 `GET /api/v1/benchmarks/compare` 与 `/summary`）。
- `download_complex_pdfs.py`：自动拉取 12 份公开大型带公式/图表/多栏 PDF 到 `.cache/`（已被 `.gitignore` 忽略，不污染仓库体积）。
