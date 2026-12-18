#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${CORPDOCK_URL:-http://localhost:8080}"

python3 - "$BASE_URL" <<'PY'
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

base = sys.argv[1].rstrip("/")
bearer_token = os.environ.get("CORPDOCK_TOKEN", "").strip()
auth_hint_printed = False

if not bearer_token and os.environ.get("CORPDOCK_USERNAME") and os.environ.get("CORPDOCK_PASSWORD"):
    try:
        login_body = json.dumps({
            "username": os.environ["CORPDOCK_USERNAME"],
            "password": os.environ["CORPDOCK_PASSWORD"],
        }).encode("utf-8")
        lreq = urllib.request.Request(
            f"{base}/api/v1/auth/login",
            data=login_body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(lreq, timeout=8) as lresp:
            bearer_token = json.loads(lresp.read().decode("utf-8")).get("token", "")
    except Exception as e:
        print(f"[!] 使用环境变量登录失败: {e}")

def get_json(path, admin=False):
    req = urllib.request.Request(f"{base}{path}")
    if admin:
        if bearer_token:
            req.add_header("Authorization", f"Bearer {bearer_token}")
        else:
            req.add_header("X-CorpDock-User-ID", "user-admin")
    with urllib.request.urlopen(req, timeout=8) as resp:
        return json.loads(resp.read().decode("utf-8"))

def report_admin_err(label, err):
    global auth_hint_printed
    if isinstance(err, urllib.error.HTTPError) and err.code == 401:
        if not auth_hint_printed:
            print("[i] 当前已开启强制登录鉴权（CORPDOCK_AUTH_MODE=required），管理深度体检需身份凭证：")
            print("    示例: CORPDOCK_USERNAME=leo CORPDOCK_PASSWORD='你的密码' make doctor")
            print("    或  : CORPDOCK_TOKEN='你的JWT或cd_sk_密钥' make doctor")
            auth_hint_printed = True
        return
    print(f"[!] {label}: {err}")

print("============================================================")
print("  CorpDock 企坞 · 企业级生产就绪度与健康体检 (make doctor)")
print("============================================================")

try:
    h = get_json("/api/v1/health")
    print(f"[✓] 服务版本      : v{h.get('version', '?')} ({h.get('service', 'corpdock-server')})")
    print(f"[✓] 数据库 / 存储 : database={h.get('database')} | storage={h.get('storage_driver')}")
    print(f"[✓] 文档解析引擎  : {h.get('parser_driver')}")
except Exception as e:
    print(f"[✗] 无法连接 {base}/api/v1/health: {e}")
    sys.exit(1)

try:
    d = get_json("/api/v1/system/diagnostics", admin=True)
    pg = d.get("postgres", {})
    print(f"[✓] Go 运行态     : {d.get('go_version')} | Goroutines={d.get('goroutines')} | Heap={d.get('heap_alloc_mb', 0):.2f} MiB")
    print(f"[✓] PostgreSQL 17 : size={pg.get('database_size')} | indexes={pg.get('total_indexes')} | HNSW={pg.get('hnsw_vector_idx')} | pool={pg.get('pool_acquired')}/{pg.get('pool_total')}")
    print(f"\n--- 生产就绪检查 ({d.get('readiness_passed')}/{d.get('readiness_total')} 项达标) ---")
    for ck in d.get("readiness_checks", []):
        icon = "✓" if ck.get("status") == "pass" else "!"
        print(f"  [{icon}] {ck.get('label')}: {ck.get('detail')}")
except Exception as e:
    report_admin_err("获取系统诊断失败", e)

try:
    dr = get_json("/api/v1/system/drivers", admin=True)
    drivers = dr.get("drivers") or dr.get("items") or []
    print(f"\n[✓] 可插拔架构    : {len(drivers)} 个 Go 核心接口驱动在线")
except Exception as e:
    report_admin_err("获取驱动列表失败", e)

try:
    tc = get_json("/api/v1/tools/catalog", admin=True)
    tools = tc.get("items") or []
    has_sub = any(t.get("id") == "delegate_subagent" for t in tools)
    print(f"[✓] Agent 工具集  : {len(tools)} 个内置工具就绪 (只读子专家 delegate_subagent={'OK' if has_sub else 'MISSING'})")
except Exception as e:
    report_admin_err("获取内置工具清单失败", e)

try:
    bs = get_json("/api/v1/billing/summary", admin=True)
    tot = bs.get("totals") or {}
    print(f"[✓] KV 缓存效率   : 命中 {tot.get('cached_tokens', 0):,} / {tot.get('prompt_tokens', 0):,} prompt tok ({tot.get('cache_hit_pct', 0)}%)")
except Exception as e:
    report_admin_err("获取 KV 缓存统计失败", e)

try:
    c = get_json("/api/v1/security/compliance-report", admin=True)
    print(f"[✓] AI 安全合规   : {c.get('score')}/100 ({c.get('grade')} 级) · 7 维实时审计就绪")
except Exception as e:
    report_admin_err("获取合规自检报告失败", e)

try:
    rb = get_json("/api/v1/enterprise/readiness-brief", admin=True)
    print(f"[✓] 6 维企业就绪  : {rb.get('score')}/100 ({rb.get('grade')} 级)")
    for pl in rb.get("pillars", []):
        icon = "✓" if pl.get("status") == "ready" else "△"
        print(f"    [{icon}] {pl.get('label')}: {pl.get('score')}/{pl.get('max')}")
except Exception as e:
    report_admin_err("获取 6 维企业就绪简报失败", e)

print("\n--- Docker 容器状态 ---")
try:
    out = subprocess.check_output(
        ["docker", "compose", "ps", "--format", "table {{.Name}}\t{{.Status}}\t{{.Ports}}"],
        text=True,
        stderr=subprocess.DEVNULL,
    )
    print(out.strip())
except Exception:
    print("  (跳过 docker compose ps，当前环境未运行在 compose 目录)")

print("============================================================")
PY
