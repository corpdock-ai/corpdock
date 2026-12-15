#!/usr/bin/env python3
"""
CorpDock 评测历史对比工具 (benchmarks/compare.py)
直接查询 CorpDock PostgreSQL (/api/v1/benchmarks/compare & /summary)，输出 A/B 指标差异表。
"""
import argparse
import json
import os
import urllib.parse
import urllib.request


def req(base_url, path, token):
    r = urllib.request.Request(
        base_url.rstrip("/") + path,
        headers={"Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(r, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def login(base_url, user, pwd):
    r = urllib.request.Request(
        base_url.rstrip("/") + "/api/v1/auth/login",
        data=json.dumps({"username": user, "password": pwd}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(r, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))["token"]


def main():
    ap = argparse.ArgumentParser(description="对比 CorpDock 历史基准评测记录")
    ap.add_argument("--base-url", default=os.environ.get("CORPDOCK_URL", "http://localhost:8080"))
    ap.add_argument("--username", default=os.environ.get("CORPDOCK_USER", "leo"))
    ap.add_argument("--password", default=os.environ.get("CORPDOCK_PASS", "CorpDock2026"))
    ap.add_argument("--base-embedding", default="")
    ap.add_argument("--target-embedding", default="")
    ap.add_argument("--base-label", default="")
    ap.add_argument("--target-label", default="")
    ap.add_argument("--base-id", default="")
    ap.add_argument("--target-id", default="")
    ap.add_argument("--mode", default="", choices=["", "retrieval", "e2e", "all"], help="按同口径模式过滤 (retrieval / e2e)")
    ap.add_argument("--summary", action="store_true", help="查看数据库内全部评测历史汇总")
    args = ap.parse_args()

    tok = login(args.base_url, args.username, args.password)

    if args.summary or not any([args.base_embedding, args.base_label, args.base_id]):
        d = req(args.base_url, "/api/v1/benchmarks/summary", tok)
        print(f"Total persisted runs: {d['total_runs']} | Unique datasets: {d['unique_datasets']} | Embeddings: {d['embedding_models']}")
        print(f"\n{'DATASET':22s} {'EMBEDDING':24s} {'LABEL':26s} {'PASS%':7s} {'R@5%':7s} {'MRR%':7s} {'LATms':7s} {'ID'}")
        print("-" * 116)
        for row in d.get("latest") or []:
            print(
                f"{row['dataset_id']:22s} {row['embedding_model']:24s} {row['run_label'][:25]:26s} "
                f"{row['pass_rate']:6.1f}% {row['recall_at_5']:6.1f}% {row['mrr']:6.1f}% {row['avg_latency_ms']:6d}  {row['id']}"
            )
        return

    params = {}
    if args.base_id and args.target_id:
        params = {"base_id": args.base_id, "target_id": args.target_id}
    elif args.base_label and args.target_label:
        params = {"base_label": args.base_label, "target_label": args.target_label}
    else:
        params = {"base_embedding": args.base_embedding, "target_embedding": args.target_embedding}
    if args.mode and args.mode != "all":
        params["mode"] = args.mode

    qs = urllib.parse.urlencode(params)
    d = req(args.base_url, f"/api/v1/benchmarks/compare?{qs}", tok)

    if d.get("mode") == "pair":
        b, t, dl = d["base"], d["target"], d["delta"]
        print(f"Pair Comparison: {b['id']} ({b['embedding_model']}) -> {t['id']} ({t['embedding_model']})")
        print(f"  Pass Rate : {b['pass_rate']}% -> {t['pass_rate']}% ({dl['pass_rate_delta']:+.2f}%)")
        print(f"  Recall@5  : {b['recall_at_5']}% -> {t['recall_at_5']}% ({dl['recall_at_5_delta']:+.2f}%)")
        print(f"  MRR       : {b['mrr']}% -> {t['mrr']}% ({dl['mrr_delta']:+.2f}%)")
        print(f"  Answer    : {b['answer_score']}% -> {t['answer_score']}% ({dl['answer_score_delta']:+.2f}%)")
        print(f"  Latency   : {b['avg_latency_ms']}ms -> {t['avg_latency_ms']}ms ({dl['avg_latency_ms_delta']:+d}ms)")
        return

    s = d.get("summary") or {}
    print(f"=== A/B Benchmark Matrix ({d.get('dimension')}): {d.get('base_key')}  VS  {d.get('target_key')} ===")
    print(f"{'DATASET':22s} {'BASE R@5':9s} {'NEW R@5':9s} {'ΔR@5':8s} {'BASE MRR':9s} {'NEW MRR':9s} {'ΔMRR':8s} {'ΔLAT(ms)'}")
    print("-" * 96)
    for row in sorted(d.get("comparisons") or [], key=lambda x: x["dataset_id"]):
        b, t, dl = row["base"], row["target"], row["delta"]
        print(
            f"{row['dataset_id']:22s} {b['recall_at_5']:7.1f}%  {t['recall_at_5']:7.1f}%  {dl['recall_at_5_delta']:+6.1f}% "
            f"{b['mrr']:7.1f}%  {t['mrr']:7.1f}%  {dl['mrr_delta']:+6.1f}% {dl['avg_latency_ms_delta']:+7d}"
        )
    if s.get("matched_datasets", 0) > 0:
        print("-" * 96)
        print(
            f"{'MACRO AVG (' + str(s['matched_datasets']) + ')':22s} "
            f"{s['base_avg_recall_at_5']:7.1f}%  {s['target_avg_recall_at_5']:7.1f}%  {s['recall_at_5_delta']:+6.1f}% "
            f"{s['base_avg_mrr']:7.1f}%  {s['target_avg_mrr']:7.1f}%  {s['mrr_delta']:+6.1f}% "
            f"{s['target_avg_latency_ms'] - s['base_avg_latency_ms']:+7d}"
        )


if __name__ == "__main__":
    main()
