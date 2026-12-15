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
        "local_fallback": "/Users/leo/.gemini/antigravity/brain/4012a2d4-0146-46c7-b97c-1618654820f4/scratch/real_docs/attention_is_all_you_need.pdf",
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
        "title": "MMLongBench-Doc ThinkPad T480 140页硬件手册 (8.41MB, 端口示意表 + 拆机图 + 系统表)",
        "url": f"{HF_MMLONG}/t480_ug_en.pdf",
    },
    {
        "filename": "PS_2018.01.09_STEM_FINAL.pdf",
        "title": "MMLongBench-Doc Pew Research STEM 116页统计图表报告 (13.63MB, 多系列统计图与跨页大表)",
        "url": f"{HF_MMLONG}/PS_2018.01.09_STEM_FINAL.pdf",
    },
    {
        "filename": "mi_phone.pdf",
        "title": "MMLongBench-Doc Mi Phone 产品手册 (23.72MB, 硬件按键表 + 状态栏图标与功能图解)",
        "url": f"{HF_MMLONG}/mi_phone.pdf",
    },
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
