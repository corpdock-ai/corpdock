#!/usr/bin/env python3
"""
下载大型复杂带图/带公式/多栏/跨页表格 PDF 测试样本到 benchmarks/.cache/ (已被 .gitignore 忽略)
来源均为 HuggingFace MMLongBench-Doc 与 GitHub 官方仓库，校验真实 PDF 文件头，支持断点跳过。
"""
import os
import pathlib
import shutil
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent
CACHE = ROOT / ".cache"

HF_MMLONG = "https://huggingface.co/datasets/yubo2333/MMLongBench-Doc/resolve/main/documents"
GH_FINANCEBENCH = "https://raw.githubusercontent.com/patronus-ai/financebench/main/pdfs"

PDF_SOURCES = [
    {
        "filename": "DeepSeek_R1.pdf",
        "title": "DeepSeek-R1 Official Paper (1.33MB, 22p, GRPO 数学公式 + 训练曲线 + 基准大表)",
        "url": "https://raw.githubusercontent.com/deepseek-ai/DeepSeek-R1/main/DeepSeek_R1.pdf",
    },
    {
        "filename": "attention_1706.03762.pdf",
        "title": "Attention Is All You Need (2.16MB, 15p, Transformer 架构图 + Scaled Dot-Product 公式)",
        "url": "https://arxiv.org/pdf/1706.03762",
    },
    {
        "filename": "2311.16502v3.pdf",
        "title": "MMLongBench-Doc 重型学术论文 (15.99MB, 密集公式 + 多栏图 + 表格, 16条官方人工QA)",
        "url": f"{HF_MMLONG}/2311.16502v3.pdf",
    },
    {
        "filename": "2306.05425v1.pdf",
        "title": "MMLongBench-Doc 复杂学术论文 (9.35MB, 公式 + 架构图 + 消融表, 9条官方人工QA)",
        "url": f"{HF_MMLONG}/2306.05425v1.pdf",
    },
    {
        "filename": "q1-2023-bilibili-inc-investor-presentation.pdf",
        "title": "MMLongBench-Doc Bilibili 财报演示 PDF (4.07MB, 财务图表 + 营收大表, 8条官方人工QA)",
        "url": f"{HF_MMLONG}/q1-2023-bilibili-inc-investor-presentation.pdf",
    },
    {
        "filename": "earlybird-110722143746-phpapp02_95.pdf",
        "title": "MMLongBench-Doc 图表研报 PDF (3.85MB, Chart+Figure+Table 全覆盖, 9条官方人工QA)",
        "url": f"{HF_MMLONG}/earlybird-110722143746-phpapp02_95.pdf",
    },
    {
        "filename": "pumpkin_book_zh.pdf",
        "title": "Datawhale《南瓜书》(3.92MB, 200+页纯中文机器学习密集 LaTeX 公式推导与配图)",
        "url": "https://github.com/datawhalechina/pumpkin-book/releases/latest/download/pumpkin_book.pdf",
    },
    {
        "filename": "2405.09818v1.pdf",
        "title": "MMLongBench-Doc Meta Chameleon 多模态巨型论文 (24.07MB, 图表/公式/消融大表)",
        "url": f"{HF_MMLONG}/2405.09818v1.pdf",
    },
    {
        "filename": "2309.17421v2.pdf",
        "title": "MMLongBench-Doc 微软 GPT-4V 166页超巨型论文 (43.55MB, 122+图表, 极限压力测试)",
        "url": f"{HF_MMLONG}/2309.17421v2.pdf",
    },
    {
        "filename": "t480_ug_en.pdf",
        "title": "MMLongBench-Doc ThinkPad T480 140页硬件手册 (8.41MB, 端口示意表 + 拆机图 + RoHS 扫描表)",
        "url": f"{HF_MMLONG}/t480_ug_en.pdf",
    },
    {
        "filename": "PS_2018.01.09_STEM_FINAL.pdf",
        "title": "MMLongBench-Doc Pew Research STEM 116页统计图表报告 (13.63MB, 多系列统计图与跨页大表)",
        "url": f"{HF_MMLONG}/PS_2018.01.09_STEM_FINAL.pdf",
    },
    # FinanceBench SEC Form 10-K filings (7 Fortune-500 companies)
    {"filename": "AMD_2022_10K.pdf", "title": "FinanceBench AMD FY2022 SEC 10-K", "url": f"{GH_FINANCEBENCH}/AMD_2022_10K.pdf"},
    {"filename": "PEPSICO_2022_10K.pdf", "title": "FinanceBench PepsiCo FY2022 SEC 10-K", "url": f"{GH_FINANCEBENCH}/PEPSICO_2022_10K.pdf"},
    {"filename": "3M_2022_10K.pdf", "title": "FinanceBench 3M FY2022 SEC 10-K", "url": f"{GH_FINANCEBENCH}/3M_2022_10K.pdf"},
    {"filename": "BOEING_2022_10K.pdf", "title": "FinanceBench Boeing FY2022 SEC 10-K", "url": f"{GH_FINANCEBENCH}/BOEING_2022_10K.pdf"},
    {"filename": "AMERICANEXPRESS_2022_10K.pdf", "title": "FinanceBench American Express FY2022 SEC 10-K", "url": f"{GH_FINANCEBENCH}/AMERICANEXPRESS_2022_10K.pdf"},
    {"filename": "BESTBUY_2023_10K.pdf", "title": "FinanceBench Best Buy FY2023 SEC 10-K", "url": f"{GH_FINANCEBENCH}/BESTBUY_2023_10K.pdf"},
    {"filename": "CVSHEALTH_2022_10K.pdf", "title": "FinanceBench CVS Health FY2022 SEC 10-K", "url": f"{GH_FINANCEBENCH}/CVSHEALTH_2022_10K.pdf"},
    # Pew Research Chart Reports (MMLongBench-Doc)
    {"filename": "PG_2020.05.21_International-Cooperation-COVID_FINAL.pdf", "title": "Pew International Cooperation COVID Chart Report", "url": f"{HF_MMLONG}/PG_2020.05.21_International-Cooperation-COVID_FINAL.pdf"},
    {"filename": "PI_2018.11.19_algorithms_FINAL.pdf", "title": "Pew Public Attitudes on Algorithms Chart Report", "url": f"{HF_MMLONG}/PI_2018.11.19_algorithms_FINAL.pdf"},
    {"filename": "PP_2020.08.06_COVID-19-Restrictions_FINAL-1.pdf", "title": "Pew COVID-19 Restrictions Chart Report", "url": f"{HF_MMLONG}/PP_2020.08.06_COVID-19-Restrictions_FINAL-1.pdf"},
    {"filename": "PP_2019.01.17_Trump-economy_FINAL2.pdf", "title": "Pew Economic Attitudes Chart Report", "url": f"{HF_MMLONG}/PP_2019.01.17_Trump-economy_FINAL2.pdf"},
    # Visual SlideShare PPT Decks (MMLongBench-Doc)
    {"filename": "bigdatatrends-120723191058-phpapp02_95.pdf", "title": "Big Data Trends Visual Slide Deck (53p)", "url": f"{HF_MMLONG}/bigdatatrends-120723191058-phpapp02_95.pdf"},
    {"filename": "nielsen2015musicbizpresentation-final-150526143534-lva1-app6891_95.pdf", "title": "Nielsen 2015 Music Biz Visual Deck (36p)", "url": f"{HF_MMLONG}/nielsen2015musicbizpresentation-final-150526143534-lva1-app6891_95.pdf"},
    {"filename": "germanwingsdigitalcrisisanalysis-150403064828-conversion-gate01_95.pdf", "title": "Germanwings Digital Crisis Analysis Deck (23p)", "url": f"{HF_MMLONG}/germanwingsdigitalcrisisanalysis-150403064828-conversion-gate01_95.pdf"},
    # Multi-domain Enterprise PDFs (Gov Plan + Automotive E-Brochure + Equipment Service Manual)
    {"filename": "e79deb02a0c0e87511080836c5d4347b.pdf", "title": "Florida Dept. of Health Regulatory Strategic Plan", "url": f"{HF_MMLONG}/e79deb02a0c0e87511080836c5d4347b.pdf"},
    {"filename": "camry_ebrochure.pdf", "title": "Toyota Camry Product E-Brochure", "url": f"{HF_MMLONG}/camry_ebrochure.pdf"},
    {"filename": "User_Manual_1500S_Classic_EN.pdf", "title": "WMF 1500S Commercial Espresso Machine Service Manual (100p)", "url": f"{HF_MMLONG}/User_Manual_1500S_Classic_EN.pdf"},
    # Chinese CAICT Official AI Whitepapers (122p)
    {"filename": "caict_ai_2024_zh.pdf", "title": "中国信通院《人工智能发展报告（2024年）》（64页中文图表白皮书）", "url": "https://www.caict.ac.cn/kxyj/qwfb/bps/202412/P020241210548865982463.pdf"},
    {"filename": "caict_ai_gov_2024_zh.pdf", "title": "中国信通院《人工智能治理蓝皮书（2024年）》（58页中文法规标准蓝皮书）", "url": "https://www.caict.ac.cn/kxyj/qwfb/bps/202412/P020241227660032159191.pdf"},
    # Hardware Manual + Product Catalog + ACL Paper (230p)
    {"filename": "2021-Apple-Catalog.pdf", "title": "Apple Solutions 2021 Product Catalog (55p)", "url": f"{HF_MMLONG}/2021-Apple-Catalog.pdf"},
    {"filename": "stereo_headset.pdf", "title": "Sony WH-1000XM4 Wireless Stereo Headset Help Guide (151p)", "url": f"{HF_MMLONG}/stereo_headset.pdf"},
    {"filename": "2023.acl-long.386.pdf", "title": "ACL 2023 ProgramFC Long Paper (24p)", "url": f"{HF_MMLONG}/2023.acl-long.386.pdf"},
    # Round 6 — Frontier AI & Document Parsing Technical Reports (arXiv Open Access)
    {"filename": "deepseek_r1_2501.12948.pdf", "title": "DeepSeek-R1 Technical Report (86p, GRPO & Table 3)", "url": "https://arxiv.org/pdf/2501.12948.pdf"},
    {"filename": "docling_2408.09869.pdf", "title": "IBM Research Docling Technical Report (9p, TableFormer & Table 1)", "url": "https://arxiv.org/pdf/2408.09869.pdf"},
    {"filename": "microsoft_graphrag_2404.16130.pdf", "title": "Microsoft Research GraphRAG Paper (26p, Leiden & QFS)", "url": "https://arxiv.org/pdf/2404.16130.pdf"},
    {"filename": "qwen25_2412.15115.pdf", "title": "Qwen2.5 Technical Report (Model Architecture & Tables 1-8)", "url": "https://arxiv.org/pdf/2412.15115.pdf"},
    {"filename": "self_rag_2310_11511.pdf", "title": "Self-RAG ICLR 2024 Paper (30p, Reflection Tokens & Table 2)", "url": "https://arxiv.org/pdf/2310.11511.pdf"},
    {"filename": "raptor_2401_18059.pdf", "title": "RAPTOR ICLR 2024 Paper (23p, Tree Retrieval & Tables 1-8)", "url": "https://arxiv.org/pdf/2401.18059.pdf"},
]


def curl_download(url: str, dest: pathlib.Path) -> bool:
    tmp = dest.with_suffix(".part")
    cmd = ["curl", "-fsSL", "--connect-timeout", "15", "--max-time", "120", "-A", "Mozilla/5.0", "-o", str(tmp), url]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode == 0 and tmp.exists() and tmp.stat().st_size > 40_000:
            if tmp.read_bytes()[:4] == b"%PDF":
                tmp.replace(dest)
                return True
    except Exception:
        pass
    if tmp.exists():
        tmp.unlink()
    return False


def download_one(item):
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / item["filename"]
    if dest.exists() and dest.stat().st_size > 40_000 and dest.read_bytes()[:4] == b"%PDF":
        print(f"[SKIP] {dest.name} ({dest.stat().st_size/1024/1024:.2f} MB) - {item['title']}", flush=True)
        return True
    fb = item.get("local_fallback")
    if fb and os.path.exists(fb):
        shutil.copy2(fb, dest)
        print(f"[COPY] {dest.name} ({dest.stat().st_size/1024/1024:.2f} MB) from local cache", flush=True)
        return True
    print(f"[GET ] {dest.name} <- {item['url']}", flush=True)
    if curl_download(item["url"], dest):
        print(f"[OK  ] {dest.name} ({dest.stat().st_size/1024/1024:.2f} MB) - {item['title']}", flush=True)
        return True
    print(f"[FAIL] {dest.name}", flush=True)
    return False


def main():
    ok = 0
    for item in PDF_SOURCES:
        if download_one(item):
            ok += 1
    print(f"\nDownloaded/ready: {ok}/{len(PDF_SOURCES)} complex PDFs in {CACHE}")


if __name__ == "__main__":
    main()
