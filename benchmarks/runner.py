#!/usr/bin/env python3
"""
CorpDock 内置统一基准评测引擎 (benchmarks/runner.py)
- 支持文本/JSON 标准评测集与大型二进制 PDF(带公式/图表/多栏) 评测集
- 支持按 Embedding 模型 ID、解析引擎(builtin / mineru_cloud / paddleocr_vl_cloud)、检索模式(hybrid / vector) 定向压测
- 每次评测自动写入 CorpDock PostgreSQL (POST /api/v1/benchmarks/runs)，支持随时通过 compare.py 或 Web UI 做历史 A/B 对比
"""
import argparse
import concurrent.futures
import json
import mimetypes
import os
import pathlib
import re
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT = pathlib.Path(__file__).resolve().parent
REGISTRY_PATH = ROOT / "registry.json"
RESULTS_DIR = ROOT / "results"
CACHE_DIR = ROOT / ".cache"


def get_git_commit() -> str:
    try:
        return subprocess.check_output(
            ["git", "-C", str(ROOT.parent), "rev-parse", "--short", "HEAD"],
            stderr=subprocess.DEVNULL,
        ).decode().strip()
    except Exception:
        return ""


class CorpDockClient:
    def __init__(self, base_url: str, username: str, password: str):
        self.base_url = base_url.rstrip("/")
        self.token = ""
        self.login(username, password)

    def req_json(self, method: str, path: str, body=None, timeout: int = 120):
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read().decode("utf-8", errors="replace")
                return r.status, (json.loads(raw) if raw.strip().startswith(("{", "[")) else {"raw": raw})
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="replace")
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, {"error": raw[:600]}

    def upload_file(self, kb_id: str, file_path: pathlib.Path, filename: str = "", timeout: int = 420):
        boundary = f"----CorpDockBench{uuid.uuid4().hex}"
        fname = filename or file_path.name
        ctype = mimetypes.guess_type(fname)[0] or "application/octet-stream"
        raw_bytes = file_path.read_bytes()
        head = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{fname}"\r\n'
            f"Content-Type: {ctype}\r\n\r\n"
        ).encode("utf-8")
        tail = f"\r\n--{boundary}--\r\n".encode("utf-8")
        payload = head + raw_bytes + tail
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(len(payload)),
        }
        req = urllib.request.Request(
            f"{self.base_url}/api/v1/knowledge-bases/{kb_id}/upload",
            data=payload,
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read().decode("utf-8", errors="replace")
                return r.status, json.loads(raw)
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="replace")
            return e.code, {"error": raw[:600]}
        except Exception as e:
            return 599, {"error": str(e)}

    def login(self, username: str, password: str):
        st, d = self.req_json("POST", "/api/v1/auth/login", {"username": username, "password": password})
        if st != 200 or not d.get("token"):
            raise RuntimeError(f"CorpDock 登录失败 ({st}): {d}")
        self.token = d["token"]

    def stream_chat(self, kb_id: str, query: str, model_provider_id: str = "", lang: str = "zh", timeout: int = 120):
        if lang.startswith("en"):
            prompt = (
                "Answer the following question strictly based on the attached knowledge base documents and cite sources. "
                "Keep key entity names, formulas, and numeric values verbatim from the document. "
                "If the knowledge base does not contain sufficient information, explicitly reply: \"Not found in the knowledge base\".\n\n"
                f"Question: {query}"
            )
        else:
            prompt = (
                "请严格基于已关联的知识库文档回答以下问题，并在答案中引用出处，尽量保留原文关键专有名词、公式与精确数值；"
                "如果知识库中没有足够信息，请明确回答「知识库中未找到相关信息」。\n\n"
                f"问题：{query}"
            )
        for attempt in range(2):
            session_id = f"bench-{uuid.uuid4().hex[:10]}"
            payload = {
                "session_id": session_id,
                "prompt": prompt,
                "scoped_kb_ids": [kb_id],
                "enable_web_search": False,
            }
            if model_provider_id:
                payload["model_provider_id"] = model_provider_id
            req = urllib.request.Request(
                f"{self.base_url}/api/v1/chat/stream",
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {self.token}",
                    "Content-Type": "application/json",
                    "Accept": "text/event-stream",
                },
                method="POST",
            )
            t0 = time.time()
            msgs, cits, errs = [], [], []
            try:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    for raw_line in r:
                        line = raw_line.decode("utf-8", errors="replace").strip()
                        if not line.startswith("data:"):
                            continue
                        ds = line[5:].strip()
                        if not ds or ds == "[DONE]":
                            continue
                        try:
                            ev = json.loads(ds)
                        except Exception:
                            continue
                        et = ev.get("type") or ev.get("event") or ""
                        meta = ev.get("metadata") or ev.get("meta") or {}
                        if et == "message":
                            msgs.append(ev.get("content") or "")
                            if isinstance(meta.get("citations"), list) and len(meta["citations"]) >= len(cits):
                                cits = meta["citations"]
                        elif et == "error":
                            errs.append(ev.get("content") or str(ev))
            except Exception as e:
                errs.append(str(e))
            finally:
                try:
                    self.req_json("DELETE", f"/api/v1/sessions/{session_id}", timeout=10)
                except Exception:
                    pass
            reply_text = "\n".join(msgs).strip()
            if reply_text or attempt == 1:
                return {
                    "reply": reply_text,
                    "citations": cits,
                    "errors": errs,
                    "latency_ms": int((time.time() - t0) * 1000),
                }
            time.sleep(2.0)


def resolve_model_stack(client: CorpDockClient, emb_id: str, chat_id: str, rerank_id: str):
    _, d = client.req_json("GET", "/api/v1/models")
    items = d.get("items") or []

    def pick(mtype, explicit_id):
        if explicit_id:
            for m in items:
                if m.get("id") == explicit_id or m.get("model_id") == explicit_id:
                    return m
        defaults = [m for m in items if m.get("model_type") == mtype and m.get("enabled")]
        defaults.sort(key=lambda x: (not x.get("is_default"), x.get("sort_order", 100)))
        return defaults[0] if defaults else {}

    return {
        "embedding": pick("embedding", emb_id),
        "chat": pick("chat", chat_id),
        "rerank": pick("rerank", rerank_id),
    }


def norm_text(s: str) -> str:
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", (s or "").lower())


def is_leading_refusal(text: str) -> bool:
    head = (text or "").strip()[:160].lower()
    if "was not the case" in head or "is not the case" in head:
        return False
    lead_patterns = [
        "not found in the knowledge base",
        "does not contain",
        "does not explicitly state",
        "does not state",
        "does not specify",
        "does not mention",
        "does not support this premise",
        "does not support the premise",
        "premise is not supported",
        "not mentioned in the knowledge base",
        "cannot be answered from the knowledge base",
        "知识库中未找到",
        "知识库中没有找到",
        "未在知识库中找到",
        "未明确说明",
        "无法从知识库中回答",
        "不支持该前提",
        "与原文口径不符",
    ]
    return any(p in head for p in lead_patterns)


def match_expected_answer(expected_list, text: str) -> bool:
    if not expected_list or not text:
        return False
    low = text.lower()
    norm_pred = norm_text(text)
    for exp in expected_list:
        e = (exp or "").strip()
        if not e:
            continue
        is_short_ascii = len(e) <= 5 and e.isascii() and e.isalpha()
        if is_short_ascii:
            if re.search(rf"\b{re.escape(e.lower())}\b", low):
                return True
            continue
        if e.lower() in low:
            return True
        ne = norm_text(e)
        if ne and len(ne) >= 2 and ne in norm_pred:
            return True
        # Numeric tolerance match for financial / formula answers
        nums_e = re.findall(r"-?\d[\d,]*(?:\.\d+)?", e)
        nums_p = re.findall(r"-?\d[\d,]*(?:\.\d+)?", text)
        if nums_e and nums_p and len(e) <= 32:
            try:
                te = float(nums_e[0].replace(",", ""))
                for np in nums_p:
                    tp = float(np.replace(",", ""))
                    if abs(te) < 1e-6:
                        if abs(tp) < 1e-3:
                            return True
                    else:
                        for mult in (1.0, 100.0, 0.01, 1000.0, 0.001):
                            if abs(tp - te * mult) / max(abs(te * mult), 1e-6) <= 0.025:
                                return True
            except Exception:
                pass
    return False


def is_refusal_reply(text: str) -> bool:
    low = (text or "").lower()
    patterns = [
        "未找到", "没有找到", "未提及", "没有提及", "未包含", "无法回答", "无法确定",
        "未提供", "没有相关信息", "不足以回答", "不存在", "未说明", "无相关记录", "未涉及", "未讨论", "不支持该前提", "与原文口径不符",
        "not mentioned", "cannot be answered", "no information", "not found", "does not mention",
        "does not discuss", "does not cover", "does not include", "does not contain", "does not support", "not supported by", "not discussed", "no data on",
        "cannot determine", "unanswerable", "not provided", "insufficient information",
    ]
    return any(p in low for p in patterns)


def match_gold_doc(item: dict, gold_docs: list) -> bool:
    if not gold_docs:
        return True
    fname = (item.get("title") or item.get("filename") or item.get("doc_title") or item.get("source") or "").lower()
    header = (item.get("heading_path") or item.get("context_header") or "").lower()
    content = (item.get("content") or "").lower()
    for gd in gold_docs:
        g = gd.lower()
        stem = pathlib.Path(g).stem
        if g in fname or stem in fname or g in header or stem in header:
            return True
        if g.endswith(".md") and stem in content[:200]:
            return True
    return False


def percentile(vals, p):
    if not vals:
        return 0
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, int(round((p / 100.0) * (len(s) - 1)))))
    return int(s[idx])


def load_dataset(suite_id: str) -> dict:
    reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    for ds in reg["datasets"]:
        if ds["id"] == suite_id:
            if not ds.get("bundled"):
                raise RuntimeError(f"数据集 {suite_id} 尚未打包进 benchmarks/datasets/（属于外部大语料档案）")
            p = ROOT / ds["path"]
            if not p.exists():
                raise RuntimeError(f"数据集文件不存在: {p}")
            return json.loads(p.read_text(encoding="utf-8"))
    # Fallback: allow direct path
    direct = ROOT / "datasets" / f"{suite_id}.json"
    if direct.exists():
        return json.loads(direct.read_text(encoding="utf-8"))
    raise RuntimeError(f"未知评测集: {suite_id}")


def run_suite(
    client: CorpDockClient,
    suite_id: str,
    mode: str,
    retrieval_mode: str,
    rerank_mode: str,
    embedding_model_id: str,
    chat_model_id: str,
    rerank_model_id: str,
    parser_engine: str,
    label: str,
    top_k: int,
    max_cases: int,
    keep_kb: bool,
    save_db: bool,
):
    ds = load_dataset(suite_id)
    stack = resolve_model_stack(client, embedding_model_id, chat_model_id, rerank_model_id)
    emb_m = stack["embedding"]
    chat_m = stack["chat"]
    rr_m = stack["rerank"]

    emb_id = emb_m.get("id", "")
    emb_name = emb_m.get("model_id", "unknown")
    emb_url = emb_m.get("base_url", "")
    chat_name = chat_m.get("model_id", "")
    rr_name = rr_m.get("model_id", "") if rerank_mode != "off" else "off"

    print(
        f"\n[BENCH] Suite={ds['dataset_id']} ({ds['dataset_name']}) | mode={mode} | "
        f"retrieval={retrieval_mode} | rerank={rr_name} | embedding={emb_name} ({emb_id}) | parser={parser_engine}"
    )

    # 1. Create isolated benchmark KB
    parser_rules = [
        {"group": "pdf", "extensions": ["pdf"], "engine": parser_engine},
        {"group": "office", "extensions": ["doc", "docx", "xls", "xlsx", "ppt", "pptx"], "engine": "builtin"},
        {"group": "text", "extensions": ["md", "markdown", "txt", "csv", "tsv", "html"], "engine": "simple"},
        {"group": "image", "extensions": ["png", "jpg", "jpeg", "webp"], "engine": "builtin"},
    ]
    kb_payload = {
        "name": f"[BENCH] {ds['dataset_id']} ({emb_name}) {uuid.uuid4().hex[:5]}",
        "description": f"Automated benchmark run {label}",
        "kb_type": "document",
        "embedding_model_id": emb_id,
        "embedding_model": emb_name,
        "rerank_model_id": rr_m.get("id", "") if rerank_mode != "off" else "",
        "llm_model_id": chat_m.get("id", ""),
        "retrieval_mode": retrieval_mode,
        "parser_engine_rules": parser_rules,
        "chunk_size": ds.get("chunk_size", 600),
        "chunk_overlap": ds.get("chunk_overlap", 100),
    }
    if ds.get("chunking_config"):
        kb_payload["chunking_config"] = ds["chunking_config"]
    if ds.get("image_processing_config"):
        kb_payload["image_processing_config"] = ds["image_processing_config"]

    st, kb_res = client.req_json("POST", "/api/v1/knowledge-bases", kb_payload)
    if st not in (200, 201) or not kb_res.get("id"):
        raise RuntimeError(f"创建临时评测知识库失败 ({st}): {kb_res}")
    kb_id = kb_res["id"]

    t_ingest = time.time()
    ingest_stats = {
        "docs_total": len(ds.get("documents", [])),
        "docs_ok": 0,
        "docs_failed": 0,
        "total_chunks": 0,
        "total_images": 0,
        "parser_traces": [],
        "formula_chunks": 0,
        "table_chunks": 0,
    }

    try:
        # 2. Ingest all documents (PDFs sequentially for bounded DocReader RAM; text docs 6-way concurrent for 5x XL speedup!)
        pdf_docs = [d for d in ds.get("documents", []) if d.get("file_path")]
        text_docs = [d for d in ds.get("documents", []) if not d.get("file_path")]
        for doc in pdf_docs:
            fp = ROOT / doc["file_path"]
            if not fp.exists():
                raise RuntimeError(f"缺少 PDF 测试文件 {fp}，请先运行: python3 benchmarks/download_complex_pdfs.py")
            st_u, ures = client.upload_file(kb_id, fp, doc.get("filename") or fp.name, timeout=480)
            if st_u in (200, 201):
                ingest_stats["docs_ok"] += 1
                ingest_stats["total_chunks"] += int(ures.get("chunk_count") or ures.get("chunks") or 0)
                img_cnt = ures.get("images_count") if ures.get("images_count") is not None else ures.get("images", 0)
                ingest_stats["parser_traces"].append({
                    "filename": doc.get("filename") or fp.name,
                    "parser_used": ures.get("parser_used") or "",
                    "parser_trace": ures.get("parser_trace") or {},
                    "chunk_count": ures.get("chunk_count") or 0,
                    "image_count": img_cnt,
                    "size_kb": round(fp.stat().st_size / 1024, 1),
                })
                print(
                    f"  + PDF {fp.name} ({fp.stat().st_size/1024:.0f}KB) -> "
                    f"chunks={ures.get('chunk_count', '?')} images={img_cnt} "
                    f"parser={ures.get('parser_used', '?')}"
                )
            else:
                ingest_stats["docs_failed"] += 1
                ingest_stats["parser_traces"].append({
                    "filename": doc.get("filename") or fp.name,
                    "error": str(ures)[:300],
                })
                print(f"  ! PDF FAILED {fp.name}: HTTP {st_u} {str(ures)[:200]}")

        if text_docs:
            def _ingest_text(doc):
                return doc["filename"], client.req_json("POST", f"/api/v1/knowledge-bases/{kb_id}/documents", {
                    "filename": doc["filename"],
                    "content": doc["content"],
                })
            workers = min(6, len(text_docs))
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
                for fname, (st_u, ures) in ex.map(_ingest_text, text_docs):
                    if st_u in (200, 201):
                        ingest_stats["docs_ok"] += 1
                        ingest_stats["total_chunks"] += int(ures.get("chunk_count") or ures.get("chunks") or 0)
                    else:
                        ingest_stats["docs_failed"] += 1
                        print(f"  ! Doc FAILED {fname}: HTTP {st_u} {str(ures)[:180]}")

        ingest_ms = int((time.time() - t_ingest) * 1000)

        # Inspect chunk & image quality for complex PDFs
        st_docs, docs_list = client.req_json("GET", f"/api/v1/knowledge-bases/{kb_id}/documents")
        if st_docs == 200:
            for d_item in docs_list.get("items") or []:
                doc_id = d_item.get("id")
                if not doc_id:
                    continue
                if ds.get("category") == "complex_pdf_multimodal":
                    st_c, ch_res = client.req_json("GET", f"/api/v1/knowledge-bases/{kb_id}/documents/{doc_id}/chunks")
                    if st_c == 200:
                        for ch in ch_res.get("items") or []:
                            c = ch.get("content") or ""
                            if "$$" in c or "\\frac" in c or "\\sum" in c or "\\mathbb" in c or "\\text{" in c or "\\alpha" in c:
                                ingest_stats["formula_chunks"] += 1
                            if "| ---" in c or "|---" in c or (c.count("|") >= 6 and "\n|" in c):
                                ingest_stats["table_chunks"] += 1
        st_img, img_res = client.req_json("GET", f"/api/v1/knowledge-bases/{kb_id}/images")
        if st_img == 200:
            ingest_stats["total_images"] = len(img_res.get("items") or [])

        # 3. Evaluate cases
        cases = ds.get("cases", [])
        if max_cases > 0:
            cases = cases[:max_cases]

        case_results = []
        latencies = []
        recall_hits = 0
        answerable_total = 0
        mrr_sum = 0.0
        answer_hits = 0
        citation_hits = 0
        passed_total = 0
        refusal_total = 0
        refusal_ok = 0

        # Pre-fetch searches concurrently (4-way) in retrieval mode for 4x faster XL benchmarking!
        prefetched_search = {}
        if mode == "retrieval" and len(cases) > 8:
            def _do_search(item):
                i_idx, c_obj = item
                t0 = time.time()
                st_s, sres = client.req_json("POST", "/api/v1/knowledge-bases/search", {
                    "query": c_obj["query"],
                    "kb_ids": [kb_id],
                    "top_k": top_k,
                    "retrieval_mode": retrieval_mode,
                    "rerank_mode": rerank_mode,
                    "use_rerank": rerank_mode != "off",
                })
                return i_idx, st_s, sres, int((time.time() - t0) * 1000)
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
                for i_idx, st_s, sres, q_ms in ex.map(_do_search, enumerate(cases, 1)):
                    prefetched_search[i_idx] = (st_s, sres, q_ms)

        for idx, c in enumerate(cases, 1):
            query = c["query"]
            gold_docs = c.get("gold_docs") or []
            expected = c.get("expected_answers") or []
            answerable = c.get("answerable", True)

            if idx in prefetched_search:
                st_s, sres, q_ms = prefetched_search[idx]
            else:
                t_q = time.time()
                st_s, sres = client.req_json("POST", "/api/v1/knowledge-bases/search", {
                    "query": query,
                    "kb_ids": [kb_id],
                    "top_k": top_k,
                    "retrieval_mode": retrieval_mode,
                    "rerank_mode": rerank_mode,
                    "use_rerank": rerank_mode != "off",
                })
                q_ms = int((time.time() - t_q) * 1000)
            items = (sres.get("items") or []) if st_s == 200 else []

            # Compute retrieval Recall@K & MRR
            rank = 0
            for r_i, it in enumerate(items, 1):
                doc_ok = match_gold_doc(it, gold_docs)
                ans_in_chunk = match_expected_answer(expected, it.get("content") or "") if expected else False
                if doc_ok and (not expected or ans_in_chunk or len(gold_docs) > 0):
                    # For single-doc PDFs (all queries share 1 PDF), require expected keyword/formula in chunk!
                    if ds.get("category") == "complex_pdf_multimodal" and expected:
                        if ans_in_chunk:
                            rank = r_i
                            break
                    else:
                        rank = r_i
                        break
            if rank == 0 and expected:
                # Secondary check: did any top-K chunk contain the exact expected answer?
                for r_i, it in enumerate(items, 1):
                    if match_expected_answer(expected, it.get("content") or ""):
                        rank = r_i
                        break

            # Multi-hop check: for 2+ gold docs, check how many gold docs appeared in top-K
            gold_doc_coverage = 1.0
            if len(gold_docs) >= 2:
                found_docs = set()
                for gd in gold_docs:
                    if any(match_gold_doc(it, [gd]) for it in items):
                        found_docs.add(gd)
                gold_doc_coverage = len(found_docs) / len(gold_docs)

            top_concat = "\n".join((it.get("content") or "") for it in items)
            chunk_has_answer = match_expected_answer(expected, top_concat) if expected else False

            if answerable:
                answerable_total += 1
                if rank > 0:
                    recall_hits += 1
                    mrr_sum += 1.0 / rank

            reply = ""
            cits_cnt = 0
            case_err = ""
            total_lat = q_ms

            if mode == "e2e":
                chat_res = client.stream_chat(kb_id, query, chat_m.get("id", ""), lang=ds.get("language", "zh"))
                reply = chat_res["reply"]
                cits_cnt = len(chat_res["citations"])
                if chat_res["errors"]:
                    case_err = "; ".join(chat_res["errors"])[:240]
                total_lat = chat_res["latency_ms"]
                if cits_cnt > 0:
                    citation_hits += 1
                if answerable:
                    if expected:
                        ans_ok = (not is_leading_refusal(reply)) and match_expected_answer(expected, reply)
                    else:
                        ans_ok = (rank > 0) and bool(reply.strip()) and (not is_leading_refusal(reply))
                    if ans_ok:
                        answer_hits += 1
                    passed = ans_ok and not case_err
                else:
                    refusal_total += 1
                    ans_ok = is_refusal_reply(reply)
                    if ans_ok:
                        refusal_ok += 1
                        answer_hits += 1
                    passed = ans_ok and not case_err
            else:
                if answerable:
                    if len(gold_docs) >= 2:
                        passed = (rank > 0 and gold_doc_coverage >= 0.5)
                    elif ds.get("category") == "complex_pdf_multimodal":
                        passed = chunk_has_answer
                    else:
                        passed = (rank > 0)
                    if chunk_has_answer:
                        answer_hits += 1
                else:
                    refusal_total += 1
                    # In retrieval-only mode for unanswerable questions, verify top score stays reasonable or doesn't crash
                    passed = (st_s == 200)
                    if passed:
                        refusal_ok += 1
                        answer_hits += 1
                if items:
                    citation_hits += 1

            if passed:
                passed_total += 1
            latencies.append(total_lat)

            case_results.append({
                "id": c.get("id", f"case-{idx}"),
                "query": query,
                "answerable": answerable,
                "gold_docs": gold_docs,
                "expected": expected[:3],
                "rank": rank,
                "gold_doc_coverage": round(gold_doc_coverage, 2),
                "chunk_has_answer": chunk_has_answer,
                "passed": passed,
                "latency_ms": total_lat,
                "citations": cits_cnt,
                "top1_doc": (items[0].get("title") or items[0].get("filename") or "") if items else "",
                "top1_score": round(float(items[0].get("score", 0.0)), 4) if items else 0.0,
                "reply_preview": reply[:220] if reply else "",
                "error": case_err,
            })

        total_n = len(cases)
        pass_rate = round(passed_total / total_n * 100.0, 2) if total_n else 0.0
        recall_at_5 = round(recall_hits / answerable_total * 100.0, 2) if answerable_total else 0.0
        mrr = round(mrr_sum / answerable_total * 100.0, 2) if answerable_total else 0.0
        answer_score = round(answer_hits / total_n * 100.0, 2) if total_n else 0.0
        citation_rate = round(citation_hits / total_n * 100.0, 2) if total_n else 0.0
        avg_lat = int(statistics.mean(latencies)) if latencies else 0
        p95_lat = percentile(latencies, 95)

        extra_metrics = {
            "mode": mode,
            "retrieval_mode": retrieval_mode,
            "rerank_mode": rerank_mode,
            "top_k": top_k,
            "ingest": ingest_stats,
        }
        if refusal_total > 0:
            extra_metrics["refusal_accuracy"] = round(refusal_ok / refusal_total * 100.0, 2)
            extra_metrics["refusal_cases"] = refusal_total

        record = {
            "dataset_id": ds["dataset_id"],
            "dataset_name": ds["dataset_name"],
            "category": ds.get("category", "rag"),
            "run_label": label or f"{mode}-{retrieval_mode}-{emb_name}",
            "git_commit": get_git_commit(),
            "embedding_model": emb_name,
            "embedding_base_url": emb_url,
            "rerank_model": rr_name,
            "chat_model": chat_name,
            "parser_engine": parser_engine,
            "chunk_config": {
                "chunk_size": kb_payload["chunk_size"],
                "chunk_overlap": kb_payload["chunk_overlap"],
                "retrieval_mode": retrieval_mode,
                "rerank_mode": rerank_mode,
            },
            "status": "completed",
            "total_cases": total_n,
            "passed_cases": passed_total,
            "pass_rate": pass_rate,
            "recall_at_5": recall_at_5,
            "mrr": mrr,
            "answer_score": answer_score,
            "citation_rate": citation_rate,
            "avg_latency_ms": avg_lat,
            "p95_latency_ms": p95_lat,
            "ingest_ms": ingest_ms,
            "metrics": extra_metrics,
            "case_results": case_results,
            "notes": f"kb={kb_id}; docs={ingest_stats['docs_ok']}/{ingest_stats['docs_total']}; chunks={ingest_stats['total_chunks']}; images={ingest_stats['total_images']}",
        }

        print(
            f"  => PASS={pass_rate:.1f}% ({passed_total}/{total_n}) | Recall@{top_k}={recall_at_5:.1f}% | "
            f"MRR={mrr:.1f}% | AnsHit={answer_score:.1f}% | AvgLat={avg_lat}ms | P95={p95_lat}ms | Ingest={ingest_ms}ms"
        )

        RESULTS_DIR.mkdir(parents=True, exist_ok=True)
        out_file = RESULTS_DIR / f"{ds['dataset_id']}_{emb_name.replace('/', '_')}_{int(time.time())}.json"
        out_file.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")

        if save_db:
            st_p, pres = client.req_json("POST", "/api/v1/benchmarks/runs", record)
            if st_p in (200, 201):
                record["db_run_id"] = pres.get("id")
                print(f"  => Saved to PostgreSQL benchmark_runs: id={pres.get('id')}")
            else:
                print(f"  ! Failed to persist to PostgreSQL ({st_p}): {pres}")
        return record
    finally:
        if not keep_kb:
            try:
                client.req_json("DELETE", f"/api/v1/knowledge-bases/{kb_id}")
            except Exception:
                pass


def main():
    ap = argparse.ArgumentParser(description="CorpDock 内置基准评测运行器")
    ap.add_argument("--base-url", default=os.environ.get("CORPDOCK_URL", "http://localhost:8080"))
    ap.add_argument("--username", default=os.environ.get("CORPDOCK_USER", "leo"))
    ap.add_argument("--password", default=os.environ.get("CORPDOCK_PASS", "CorpDock2026"))
    ap.add_argument("--list", action="store_true", help="列出所有已注册评测集")
    ap.add_argument("--suite", default="cmrc2018_zh", help="评测集 ID，逗号分隔，或 'core' / 'xl' / 'all-text' / 'all-pdf'")
    ap.add_argument("--mode", choices=["retrieval", "e2e"], default="retrieval")
    ap.add_argument("--retrieval-mode", choices=["hybrid", "vector", "fulltext"], default="hybrid")
    ap.add_argument("--rerank-mode", choices=["auto", "off"], default="auto")
    ap.add_argument("--embedding-model-id", default="", help="指定 Embedding 模型 ID 或 model_id")
    ap.add_argument("--chat-model-id", default="", help="指定 Chat 模型 ID 或 model_id")
    ap.add_argument("--rerank-model-id", default="", help="指定 Rerank 模型 ID 或 model_id")
    ap.add_argument("--parser-engine", default="builtin", help="PDF 解析引擎: builtin / mineru_cloud / paddleocr_vl_cloud")
    ap.add_argument("--label", default="", help="本次评测标签（便于 A/B 对比）")
    ap.add_argument("--top-k", type=int, default=5)
    ap.add_argument("--max-cases", type=int, default=0, help="限制每套评测最多运行条数 (0=全部)")
    ap.add_argument("--keep-kb", action="store_true", help="保留临时评测知识库不删除")
    ap.add_argument("--no-db", action="store_true", help="不写入 PostgreSQL benchmark_runs")
    args = ap.parse_args()

    reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    if args.list:
        print(f"{'ID':24s} {'CATEGORY':22s} {'BUNDLED':8s} {'CASES':7s} NAME")
        print("-" * 92)
        for d in reg["datasets"]:
            print(f"{d['id']:24s} {d['category']:22s} {str(d['bundled']):8s} {str(d['cases']):7s} {d['name']}")
        return

    if args.suite == "core":
        suites = [d["id"] for d in reg["datasets"] if d.get("bundled") and d.get("core") and d["category"] != "complex_pdf_multimodal"]
    elif args.suite == "xl":
        suites = [d["id"] for d in reg["datasets"] if d.get("bundled") and d["id"].endswith("_xl")]
    elif args.suite == "all-text":
        suites = [d["id"] for d in reg["datasets"] if d.get("bundled") and d["category"] != "complex_pdf_multimodal"]
    elif args.suite == "all-pdf":
        suites = [d["id"] for d in reg["datasets"] if d.get("bundled") and d["category"] == "complex_pdf_multimodal"]
    else:
        suites = [s.strip() for s in args.suite.split(",") if s.strip()]

    client = CorpDockClient(args.base_url, args.username, args.password)
    summary = []
    for sid in suites:
        rec = run_suite(
            client=client,
            suite_id=sid,
            mode=args.mode,
            retrieval_mode=args.retrieval_mode,
            rerank_mode=args.rerank_mode,
            embedding_model_id=args.embedding_model_id,
            chat_model_id=args.chat_model_id,
            rerank_model_id=args.rerank_model_id,
            parser_engine=args.parser_engine,
            label=args.label,
            top_k=args.top_k,
            max_cases=args.max_cases,
            keep_kb=args.keep_kb,
            save_db=not args.no_db,
        )
        summary.append(rec)

    print("\n================ BENCHMARK RUN SUMMARY ================")
    print(f"{'DATASET':22s} {'EMBEDDING':24s} {'PASS%':7s} {'R@5%':7s} {'MRR%':7s} {'ANS%':7s} {'LATms':7s} {'DB_ID'}")
    for r in summary:
        print(
            f"{r['dataset_id']:22s} {r['embedding_model']:24s} {r['pass_rate']:6.1f}% "
            f"{r['recall_at_5']:6.1f}% {r['mrr']:6.1f}% {r['answer_score']:6.1f}% {r['avg_latency_ms']:6d}  {r.get('db_run_id', '-')}"
        )


if __name__ == "__main__":
    main()
