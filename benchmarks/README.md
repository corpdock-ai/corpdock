# CorpDock 内置自动化评测与 A/B 对比套件 (`benchmarks/`)

本目录为 CorpDock 仓库自带的标准化评测框架，支持通过 **Web 控制台（「工具箱 → 效果评测 → 系统基准评测管理与对比」）一键按分组/多选批量压测（F5 刷新不断线）** 或一行 CLI 命令，对本地/远端 CorpDock 服务进行 RAG 检索、端到端问答、超大型复杂图文/公式 PDF 解析，以及 Embedding / Rerank / Chat / Parser 引擎切换后的量化 A/B 对比与开源竞品榜单横向参考。每次评测都会自动写入 PostgreSQL 的 `benchmark_runs` 表。

## 快速开始

```bash
# 1. 查看全部已注册的 51 套评测集（其中 40 套内置可直接运行：3,212 篇文档 / 2,641 道 QA 用例）
make eval-list
# 或: python3 benchmarks/runner.py --list

# 2. 使用当前默认 Embedding（BAAI/bge-m3）运行核心基准（混合检索 + 重排）
make eval-core

# 2b. 运行 10 套 10 倍量级 XL 大规模基准（2,838 篇文档 / 2,148 道 QA 用例，支持 6 并发入库与 4 并发检索）
make eval-xl

# 3. 纯向量检索 A/B 对比（剥离 BM25/Rerank 干扰，真实衡量不同 Embedding 模型）
python3 benchmarks/runner.py --suite core --retrieval-mode vector --rerank-mode off \
  --embedding-model-id text-embedding-3-small --label vec-openai-small
python3 benchmarks/runner.py --suite core --retrieval-mode vector --rerank-mode off \
  --embedding-model-id BAAI/bge-m3 --label vec-bge-m3

# 4. 对比两次评测（直接读取 PostgreSQL benchmark_runs 历史库）
make eval-compare
python3 benchmarks/compare.py --base-label vec-openai-small --target-label vec-bge-m3

# 5. 下载并压测大型复杂 PDF 评测集（共 39 份公开 PDF，缓存于 .cache/ 不入 Git）
make eval-download-pdfs
# 5a. 中文 196 页高密数学公式书（《南瓜书》）走 MinerU Cloud 端到端评测
python3 benchmarks/runner.py --suite complex_pdf_cn_report --parser-engine mineru_cloud --mode e2e
# 5b. 43.55 MB / 166 页 GPT-4V + 24.07 MB Chameleon 巨型多模态 PDF 压测
python3 benchmarks/runner.py --suite complex_pdf_mega_44mb --mode e2e
# 5c. ThinkPad 140 页手册 + Pew STEM 116 页研报 + 小米手机手册 (45.7 MB)
python3 benchmarks/runner.py --suite complex_pdf_enterprise_manuals --mode e2e
```

## 内置可运行评测集一览（40 套 · 3,212 篇文档 · 2,641 道 QA 用例）

- **10 套大规模 XL 基准 (`make eval-xl` / `--suite xl_scale`，2,838 篇文档 / 2,148 题)**：
  - `cmrc2018_zh_xl`（125 篇 / 248 题，CMRC2018 大规模中文阅读理解）
  - `squad_v2_refusal_xl`（125 篇 / 250 题，SQuAD 2.0 大规模跨主题拒答防幻觉）
  - `pubmedqa_bio_xl`（200 篇 / 200 题，PubMedQA 临床循证医学基准）
  - `scifact_ir_xl`（337 篇 / 200 题，BEIR / MTEB SciFact 科学事实检索基准）
  - `financebench_full_150_xl`（84 份美股 10-K / 150 题，PatronusAI FinanceBench 官方全集）
  - `convfinqa_xl`（200 份 S&P 500 年报 / 200 题，独立可解财务数值推理基准）
  - `hotpotqa_multihop_xl`（499 篇 / 200 题，HotpotQA 大规模跨文档多跳推理）
  - `twowiki_multihop_xl`（468 篇 / 200 题，2WikiMultiHopQA 严格可溯源多跳基准）
  - `enterprise_haystack_500_xl`（500 篇 / 200 题，企业级 500 文档大海捞针与高并发规模压测）
  - `bilingual_mixed_300_xl`（300 篇 / 300 题，中英混排异构知识库大规模综合基准）
- **7 套核心 RAG 基准 (`--suite core`)**：`cmrc2018_zh`、`drcd_zh`、`rgb_zh_fact`、`webqa_zh`、`tatqa_table`、`hotpotqa_multihop`、`squad_v2_refusal`（覆盖中英阅读理解、繁简跨语料、表格数值推理、多跳推理、事实拒答）。
- **7 套专业领域、多跳与对抗压测基准**：
  - `legal_contract_rag`（LegalBench-RAG 风格企业 SaaS 法务合同 MSA/DPA/SLA/NDA 条款精检，15 题）
  - `pubmedqa_bio_en`（HuggingFace `qiaojin/PubMedQA` 20 篇真实临床循证摘要，20 题）
  - `twowiki_multihop`（HuggingFace `framolfese/2WikiMultihopQA` 跨文档多跳桥接与对比推理，20 题）
  - `multihop_rag_news`（MultiHop-RAG 风格跨报道时序推理、数据演进追踪与冲突核查，15 题）
  - `rag_adversarial_stress`（企业级对抗压测：新旧版本冲突 / 孪生型号混淆 / 前提翻转 / 单位换算 / 拒答，16 题）
  - `code_api_docs_rag`（RAGBench-TechQA 风格 pgvector/Docker/Nginx 研发排障与错误码精检，14 题）
  - `finqa_zh_reports`（FinQA-ZH 中文上市公司年报多表指标读取与跨期同比/分红计算，11 题）
- **16 套大型复杂 PDF 多模态基准**：
  - `complex_pdf_formulas`（24 MB · 181 页，含 MMMU 117 页 447 图与 DeepSeek-R1 / Attention 公式论文）
  - `complex_pdf_cn_report`（3.74 MB · 196 页，中文高密公式书《南瓜书》）
  - `complex_pdf_mineru_lab`（7.5 MB · 64 页，DeepSeek-R1 + Attention + Bilibili 财报演示文稿，适合对比四引擎）
  - `complex_pdf_mineru_heavy`（37.3 MB，24.07 MB Chameleon + 9.35 MB MIMIC-IT + 3.85 MB Earlybird 41 页纯扫描图表 PPT）
  - `complex_pdf_mega_44mb`（80.8 MB 含 43.55 MB / 166 页 / 309 图 GPT-4V 与 24.07 MB Chameleon 论文）
  - `complex_pdf_enterprise_manuals`（22 MB · 256 页，ThinkPad T480 硬件手册含第 160 页 RoHS 扫描合规表 + Pew STEM 116 页图表报告）
  - `complex_pdf_financebench_10k`（9.4 MB · 3 份美股 SEC Form 10-K 年报：AMD + PepsiCo + 3M）
  - `complex_pdf_financebench_4industries`（6.1 MB · 4 份跨行业 SEC Form 10-K 年报：Boeing + American Express + Best Buy + CVS Health）
  - `complex_pdf_visual_infographics`（4.4 MB · 4 份 Pew Research 官方多图表调研报告，18 道纯图表读数与跨页差值真题）
  - `complex_pdf_visual_slidedecks`（7.2 MB · 3 份 SlideShare 商业 PPT 幻灯片，112 页纯视觉截图/矩阵/信息图）
  - `complex_pdf_enterprise_domains`（5.9 MB · 政府监管战略规划 + 丰田凯美瑞产品电子册 + WMF 1500S 百页故障码维修手册）
  - `complex_pdf_zh_caict_whitepapers`（7.5 MB · 122 页中国信通院《人工智能发展报告 2024》与《人工智能治理蓝皮书 2024》中文白皮书）
  - `complex_pdf_hardware_and_nlp`（8.7 MB · 230 页：Apple 2021 方案目录 + Sony WH-1000XM4 151 页手册 + ACL 2023 ProgramFC 顶会论文）
  - `complex_pdf_tech_specs`（10.3 MB · 95 页：arXiv DeepSeek-R1 86 页 + IBM Docling 9 页技术报告多表与管线基准）
  - `complex_pdf_graphrag_qwen`（8.6 MB · Microsoft Research GraphRAG 26 页 + Qwen2.5 技术报告架构与多表基准）
  - `complex_pdf_rag_surveys`（3.8 MB · ICLR 2024 经典 RAG 论文 Self-RAG 30 页 + RAPTOR 23 页公式与多表基准）

## 目录说明

- `registry.json`：评测集元数据总档案。
- `datasets/`：40 套轻量化标准 JSON 评测集（已入库 Git，方便随时复现回归）。
- `build_xl_datasets.py`：从公开权威基准（CMRC2018 / SQuAD 2.0 / PubMedQA / BEIR SciFact / FinanceBench / ConvFinQA / HotpotQA / 2WikiMultiHopQA / 企业大海捞针 / 中英混排）可复现构建 10 套 XL 大规模评测集的脚本。
- `runner.py`：CLI 执行引擎（自动建临时知识库 → 上传文档/PDF → 检索或流式问答 → 零误放过严格评分 → 写入 `POST /api/v1/benchmarks/runs` → 自动清理临时知识库与会话）。
- `compare.py`：CLI 历史对比工具（对接 `GET /api/v1/benchmarks/compare` 与 `/summary`）。
- `download_complex_pdfs.py`：自动拉取 39 份公开大型复杂 PDF 到 `.cache/`（已被 `.gitignore` 忽略，不污染仓库体积）。
