#!/usr/bin/env bash
# CorpDock (企坞) — One-Command Live E2E & Security Smoke Suite
# Usage:
#   make smoke
#   CORPDOCK_URL=http://localhost:3000 bash scripts/smoke-e2e.sh
#
# Non-destructive: any temporary test API key created during gateway checks is
# revoked and deleted automatically in the finally block (zero DB residue).
set -euo pipefail

BASE_URL="${CORPDOCK_URL:-http://localhost:3000}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 is required to run scripts/smoke-e2e.sh" >&2
  exit 1
fi

export CORPDOCK_SMOKE_BASE="$BASE_URL"

python3 - <<'PY'
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ["CORPDOCK_SMOKE_BASE"].rstrip("/")
t0 = time.time()
passed = 0
failed = []

def http_req(method, path, token=None, body=None, extra_headers=None, timeout=15):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", "ignore"), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "ignore"), dict(e.headers)
    except Exception as e:
        return 0, str(e), {}

def check(name, cond, detail=""):
    global passed
    if cond:
        passed += 1
        print(f"  \033[32m[PASS]\033[0m {name}")
    else:
        failed.append((name, detail))
        print(f"  \033[31m[FAIL]\033[0m {name} -> {detail}")

print(f"\n=== CorpDock Live E2E & Security Smoke Suite ({BASE}) ===\n")

# 1. Health, Frontend & Observability
code, body, _ = http_req("GET", "/api/v1/health")
health = json.loads(body) if code == 200 else {}
check(
    "Health endpoint (DB + ObjectStore + Parser)",
    code == 200 and health.get("database") == "ok" and health.get("object_storage") == "ok",
    f"status={code} body={body[:160]}",
)

code, html, _ = http_req("GET", "/")
check(
    "Web UI served via Nginx (index.html)",
    code == 200 and "CorpDock" in html,
    f"status={code}",
)

# 2. 3-Role JWT Login
tokens = {}
for uid in ("user-admin", "user-sales1", "user-fin1"):
    c, b, _ = http_req("POST", "/api/v1/auth/login", body={"user_id": uid})
    tok = json.loads(b).get("token", "") if c == 200 else ""
    tokens[uid] = tok
    check(f"JWT login ({uid})", c == 200 and len(tok) > 20, f"status={c} body={b[:120]}")

t_admin = tokens["user-admin"]
t_sales = tokens["user-sales1"]
t_fin = tokens["user-fin1"]

# 3. Diagnostics & Prometheus /metrics
code, body, _ = http_req("GET", "/api/v1/system/diagnostics", token=t_admin)
diag = json.loads(body) if code == 200 else {}
pg = diag.get("postgres") or {}
check(
    "System diagnostics (PG17 indexes >= 100 & HNSW ready)",
    code == 200 and int(pg.get("total_indexes", 0)) >= 100 and bool(pg.get("hnsw_vector_idx")),
    f"status={code} pg={pg}",
)

code, metrics, _ = http_req("GET", "/metrics", token=t_admin)
check(
    "Prometheus /metrics exposes build, pool & LLM retry telemetry",
    code == 200
    and "corpdock_build_info" in metrics
    and "corpdock_db_pool_conns" in metrics
    and "corpdock_llm_retries_total" in metrics,
    f"status={code}",
)

# 4. RBAC Policy Firewall (Non-admin restrictions)
rbac_cases = [
    ("member blocked on GET /api/v1/credentials -> 403", "GET", "/api/v1/credentials", t_fin, None, 403),
    ("dept_admin blocked on GET /api/v1/credentials -> 403", "GET", "/api/v1/credentials", t_sales, None, 403),
    ("member blocked on GET /api/v1/api-keys -> 403", "GET", "/api/v1/api-keys", t_fin, None, 403),
    ("member blocked on GET /metrics -> 403", "GET", "/metrics", t_fin, None, 403),
    ("member blocked on POST /api/v1/users/import-csv -> 403", "POST", "/api/v1/users/import-csv", t_fin, {"csv_text": "a,b"}, 403),
    ("sales blocked on GET /api/v1/storage/objects -> 403", "GET", "/api/v1/storage/objects", t_sales, None, 403),
    ("sales blocked on private storage download -> 403", "GET", "/api/v1/storage/download?key=artifacts/x/a.xlsx", t_sales, None, 403),
    ("fin blocked on storage traversal payload -> 403", "GET", "/api/v1/storage/download?key=kb-images/../artifacts/a.xlsx&inline=1", t_fin, None, 403),
    ("dept_admin blocked on POST /api/v1/skills/x/override-risk -> 403", "POST", "/api/v1/skills/skill-test/override-risk", t_sales, {"reason": "bypass"}, 403),
    ("member blocked on GET /api/v1/skills/stats -> 403", "GET", "/api/v1/skills/stats", t_fin, None, 403),
    ("member blocked on POST /api/v1/commands -> 403", "POST", "/api/v1/commands", t_fin, {"name": "evil", "prompt_template": "x"}, 403),
    ("member blocked on GET /api/v1/connectors/stats -> 403", "GET", "/api/v1/connectors/stats", t_fin, None, 403),
    ("member blocked on GET /api/v1/runtimes -> 403", "GET", "/api/v1/runtimes", t_fin, None, 403),
    ("member blocked on GET /api/v1/evals/suites -> 403", "GET", "/api/v1/evals/suites", t_fin, None, 403),
    ("member blocked on GET /api/v1/channels/bridge-status -> 403", "GET", "/api/v1/channels/bridge-status", t_fin, None, 403),
    ("member blocked on POST /api/v1/channels/feishu/card-callback -> 403", "POST", "/api/v1/channels/feishu/card-callback", t_fin, {"approval_id": "appr-smoke", "approved": True}, 403),
    ("unbound IM webhook card approval blocked -> 403", "POST", "/api/v1/channels/feishu/webhook", None, {"open_id": "guest_evil_999", "action": {"value": {"approval_id": "appr-smoke", "approved": True}}}, 403),
    ("admin self-disable lockout guard -> 400", "PATCH", "/api/v1/users/user-admin", t_admin, {"status": "disabled"}, 400),
    ("admin allowed on GET /api/v1/storage/objects -> 200", "GET", "/api/v1/storage/objects", t_admin, None, 200),
]
for label, m, p, tok, payload, want in rbac_cases:
    c, b, _ = http_req(m, p, token=tok, body=payload)
    check(label, c == want, f"got {c} want {want} body={b[:120]}")

# 5. Cross-Department Anti-IDOR (KB Search Spoofing, Graph, FAQ Export, Wiki Binding)
c, b, _ = http_req(
    "POST",
    "/api/v1/knowledge-bases/search",
    token=t_sales,
    body={"query": "财务报销", "kb_ids": ["kb-finance"], "user_dept_ids": ["dept-fin"]},
)
sr = json.loads(b) if c == 200 else {}
check(
    "KB search anti-spoofing blocks sales probing kb-finance",
    c == 200 and sr.get("engine_used") == "rbac_blocked" and len(sr.get("items") or []) == 0,
    f"status={c} resp={b[:160]}",
)

idor_cases = [
    ("sales blocked on kb-finance graph query -> 403", "POST", "/api/v1/knowledge-bases/kb-finance/graph/query", t_sales, {"query": "报销", "user_dept_ids": ["dept-fin"]}, 403),
    ("sales blocked on kb-finance FAQ export -> 403", "GET", "/api/v1/knowledge-bases/kb-finance/faq/export", t_sales, None, 403),
    ("sales blocked binding kb-finance to new Wiki -> 403", "POST", "/api/v1/wikis", t_sales, {"name": "smoke-evil", "kb_id": "kb-finance"}, 403),
    ("sales blocked rewriting kb-finance ACL -> 403", "PUT", "/api/v1/knowledge-bases/kb-finance", t_sales, {"name": "pwned", "allowed_dept_ids": ["dept-root"]}, 403),
    ("sales blocked deleting kb-finance -> 403", "DELETE", "/api/v1/knowledge-bases/kb-finance", t_sales, None, 403),
    ("sales blocked binding kb-finance to slash command -> 403", "POST", "/api/v1/commands", t_sales, {"name": "smoke-evil-cmd", "prompt_template": "test", "kb_ids": ["kb-finance"]}, 403),
    ("sales blocked binding kb-finance to new Agent -> 403", "POST", "/api/v1/agents", t_sales, {"name": "smoke-evil-agent", "kb_ids": ["kb-finance"]}, 403),
    ("sales blocked pointing SQL datasource at internal postgres -> 400", "POST", "/api/v1/datasources", t_sales, {"name": "evil-ds", "driver": "postgres", "dsn": "postgres://corpdock:pass@postgres:5432/corpdock"}, 400),
    ("admin allowed on kb-finance graph query -> 200", "POST", "/api/v1/knowledge-bases/kb-finance/graph/query", t_admin, {"query": "报销"}, 200),
]
for label, m, p, tok, payload, want in idor_cases:
    c, b, _ = http_req(m, p, token=tok, body=payload)
    check(label, c == want, f"got {c} want {want} body={b[:120]}")

# 6. SSRF Guard on Connector Pre-Save Probe
for label, target in [
    ("SSRF guard blocks AWS metadata 169.254.169.254 -> 400", "http://169.254.169.254/latest/meta-data/"),
    ("SSRF guard blocks internal Docker host corpdock-rustfs -> 400", "http://corpdock-rustfs:9000"),
]:
    c, b, _ = http_req("POST", "/api/v1/connectors/probe", token=t_admin, body={"endpoint_url": target})
    check(label, c == 400, f"got {c} body={b[:120]}")

# 6b. Object Storage Center SSRF, LocalRoot Boundary & Traversal Hardening
c, b, _ = http_req(
    "POST",
    "/api/v1/storage/test",
    token=t_admin,
    body={"provider": "s3", "endpoint": "169.254.169.254", "bucket": "test"},
)
check("Storage test blocks AWS metadata SSRF -> 400", c == 400, f"got {c} body={b[:120]}")
c, b, _ = http_req(
    "POST",
    "/api/v1/storage/test",
    token=t_admin,
    body={"provider": "local", "local_root": "/etc"},
)
check("Storage test blocks out-of-bounds LocalRoot /etc -> 400", c == 400, f"got {c} body={b[:120]}")
c, b, _ = http_req("DELETE", "/api/v1/storage/objects?key=../../etc/passwd", token=t_admin)
check("Storage delete blocks traversal key -> 400", c == 400, f"got {c} body={b[:120]}")

# 6c. Dept-Admin Audit & Billing Export Department Isolation
c, b, _ = http_req("GET", "/api/v1/audit/export?format=json", token=t_sales)
aud = json.loads(b) if c == 200 else {}
aud_items = aud.get("items") or []
leaked_aud = [x for x in aud_items if x.get("actor_user_id") in ("user-admin", "user-fin1")]
check(
    "dept_admin audit export isolates out super_admin & finance rows",
    c == 200 and len(leaked_aud) == 0,
    f"status={c} total={len(aud_items)} leaked={len(leaked_aud)}",
)
c, b, _ = http_req("GET", "/api/v1/billing/export?format=json", token=t_sales)
led = json.loads(b) if c == 200 else {}
led_items = led.get("items") or []
leaked_led = [x for x in led_items if x.get("department_id") not in ("", "dept-sales")]
check(
    "dept_admin billing export isolates out cross-dept ledger rows",
    c == 200 and len(leaked_led) == 0,
    f"status={c} total={len(led_items)} leaked={len(leaked_led)}",
)
c, b, _ = http_req("GET", "/api/v1/billing/summary", token=t_sales)
bsum = json.loads(b) if c == 200 else {}
sum_depts = [d.get("department_id") for d in (bsum.get("by_department") or [])]
sum_users = [u.get("user_id") for u in (bsum.get("by_user") or [])]
check(
    "dept_admin billing summary isolates out cross-dept users & departments",
    c == 200 and all(d == "dept-sales" for d in sum_depts) and "user-fin1" not in sum_users and "user-admin" not in sum_users,
    f"status={c} depts={sum_depts} users={sum_users}",
)

# 6d. Cross-Dept Scope Escalation, Member Full-Access Guard, Memory Import Cap & Embed Agent Guard
c, b, _ = http_req(
    "POST",
    "/api/v1/agents",
    token=t_sales,
    body={"name": "smoke-cross-dept-agent", "allowed_dept_ids": ["dept-fin"]},
)
check("dept_admin blocked creating Agent for sibling dept-fin -> 403", c == 403, f"got {c} body={b[:120]}")

c, b, _ = http_req(
    "POST",
    "/api/v1/knowledge-bases",
    token=t_sales,
    body={"name": "smoke-cross-dept-kb", "allowed_dept_ids": ["dept-root"]},
)
check("dept_admin blocked creating company-wide dept-root KB -> 403", c == 403, f"got {c} body={b[:120]}")

c, b, _ = http_req(
    "POST",
    "/api/v1/embed-channels",
    token=t_sales,
    body={"name": "smoke-unscoped-embed"},
)
check("dept_admin blocked creating unscoped embed channel -> 400", c == 400, f"got {c} body={b[:120]}")

c, b, _ = http_req(
    "PATCH",
    "/api/v1/sessions/sess-smoke-nonexistent",
    token=t_fin,
    body={"permission_mode": "full_access"},
)
check("member blocked enabling full_access permission mode -> 403", c == 403, f"got {c} body={b[:120]}")

c, b, _ = http_req(
    "POST",
    "/api/v1/memories/import",
    token=t_fin,
    body={"raw_text": "A" * 140000},
)
check("memory batch import rejects >128KiB payload -> 400", c == 400, f"got {c} body={b[:120]}")

# 7. Tri-IM Webhook Challenge Handshake (Non-destructive)
c, b, _ = http_req(
    "POST",
    "/api/v1/channels/feishu/webhook",
    body={"type": "url_verification", "challenge": "corpdock-smoke-challenge"},
)
ch = json.loads(b) if c == 200 else {}
check(
    "Feishu webhook url_verification challenge handshake",
    c == 200 and ch.get("challenge") == "corpdock-smoke-challenge",
    f"status={c} body={b[:120]}",
)

# 8. OpenAI-Compatible API Gateway Key Lifecycle (Create -> /v1/models -> Revoke -> 401 -> Delete)
temp_key_id = ""
try:
    c, b, _ = http_req(
        "POST",
        "/api/v1/api-keys",
        token=t_admin,
        body={"name": "smoke-e2e-temp", "rate_limit_rpm": 30},
    )
    created = json.loads(b) if c in (200, 201) else {}
    temp_key_id = created.get("id", "")
    raw_key = created.get("api_key") or created.get("raw_key") or created.get("key") or ""
    check(
        "OpenAI Gateway: create scoped cd_sk_... key",
        c in (200, 201) and bool(temp_key_id) and raw_key.startswith("cd_sk_"),
        f"status={c} body={b[:160]}",
    )

    if raw_key:
        c2, b2, _ = http_req("GET", "/v1/models", token=raw_key)
        m2 = json.loads(b2) if c2 == 200 else {}
        check(
            "OpenAI Gateway: GET /v1/models with scoped key -> 200",
            c2 == 200 and isinstance(m2.get("data"), list),
            f"status={c2} body={b2[:140]}",
        )

        c3, b3, _ = http_req("POST", f"/api/v1/api-keys/{temp_key_id}/revoke", token=t_admin)
        c4, b4, _ = http_req("GET", "/v1/models", token=raw_key)
        check(
            "OpenAI Gateway: revoked key immediately rejected -> 401",
            c3 == 200 and c4 == 401,
            f"revoke={c3} after_revoke={c4} body={b4[:120]}",
        )
finally:
    if temp_key_id:
        http_req("DELETE", f"/api/v1/api-keys/{temp_key_id}", token=t_admin)

elapsed = time.time() - t0
print(f"\n=== Summary: {passed} passed, {len(failed)} failed ({elapsed:.2f}s) ===")
if failed:
    for name, detail in failed:
        print(f"  FAILED: {name} | {detail}")
    sys.exit(1)
PY
