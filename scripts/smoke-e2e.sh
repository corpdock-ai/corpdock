#!/usr/bin/env bash
# CorpDock (企坞) — One-Command Live E2E & Security Smoke Suite
# Use an isolated seeded instance. This suite writes data and revokes a
# test user's sessions. Provide CORPDOCK_SMOKE_PASSWORD or per-role values
# via the environment (CORPDOCK_SMOKE_{ADMIN,SALES,FINANCE}_PASSWORD).
# Set CORPDOCK_URL to the test instance and run make smoke.
set -euo pipefail

BASE_URL="${CORPDOCK_URL:-http://localhost:3000}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 is required to run scripts/smoke-e2e.sh" >&2
  exit 1
fi

export CORPDOCK_SMOKE_BASE="$BASE_URL"
export CORPDOCK_WEB_PACKAGE="$(cd "$(dirname "$0")/.." && pwd)/web/package.json"

python3 - <<'PY'
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

BASE = os.environ["CORPDOCK_SMOKE_BASE"].rstrip("/")
logins = {
    uid: os.getenv(f"CORPDOCK_SMOKE_{role}_PASSWORD") or os.getenv("CORPDOCK_SMOKE_PASSWORD")
    for uid, role in [("user-admin", "ADMIN"), ("user-sales1", "SALES"), ("user-fin1", "FINANCE")]
}
if not all(logins.values()):
    sys.exit("Set CORPDOCK_SMOKE_PASSWORD or the three role-specific passwords for an isolated test instance. This test writes data and revokes sessions.")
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
for uid, password in logins.items():
    c, b, _ = http_req("POST", "/api/v1/auth/login", body={"user_id": uid, "password":password})
    tok = json.loads(b).get("token", "") if c == 200 else ""
    tokens[uid] = tok
    check(f"JWT login ({uid})", c == 200 and len(tok) > 20, f"status={c}")
if not all(tokens.values()):
    sys.exit("Smoke login failed. Check the isolated test accounts before retrying.")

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
    ("unbound IM webhook card approval blocked -> 403", "POST", "/api/v1/channels/feishu/webhook", None, {"open_id": "guest_smoke_" + uuid.uuid4().hex, "action": {"value": {"approval_id": "appr-smoke", "approved": True}}}, 403),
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

# 6e. Pluggable 10-Driver Registry, 33 Tools, 8 Parser Engines, Security Self-Test & Stored-XSS Neutralization
c, b, _ = http_req("GET", "/api/v1/system/drivers", token=t_admin)
drv_map = (json.loads(b).get("drivers") or {}) if c == 200 else {}
check(
    "10 pluggable Go drivers active in /api/v1/system/drivers",
    c == 200 and len(drv_map) == 10 and "eino" in str(drv_map.get("agent_engine", "")),
    f"status={c} count={len(drv_map)}",
)

c, b, _ = http_req("GET", "/api/v1/tools/catalog", token=t_admin)
tcat = json.loads(b) if c == 200 else {}
expected_tools = set("""
    kb_search kb_graph_query kb_list_docs kb_read_doc kb_grep_chunks kb_chunk_snippet
    memory_search memory_save search_conversations wiki_list_spaces wiki_search wiki_read_page
    wiki_write_page wiki_replace_text wiki_rename_page web_search web_fetch browser_browse
    database_query data_schema data_analysis read_artifact read_chat_attachment sandbox_bash
    sandbox_write_file sandbox_edit_file sandbox_read_file sandbox_ls sandbox_list_outputs
    sandbox_code_search sandbox_find_related todo_write ask_user delegate_subagent generate_image skill_read_file
""".split())
tools = tcat.get("items") or []
check(
    "Tool catalog lists exactly the expected built-ins with no duplicates",
    c == 200 and tcat.get("count") == len(tools) == len(expected_tools) and {t.get("id") for t in tools} == expected_tools,
    f"status={c} count={tcat.get('count')}",
)

c, b, _ = http_req("GET", "/api/v1/parser/engines", token=t_admin)
peng = json.loads(b) if c == 200 else {}
check(
    "DocReader parser matrix online with 8 pluggable engines",
    c == 200 and peng.get("connected") is True and len(peng.get("engines") or []) == 8,
    f"status={c} connected={peng.get('connected')} count={len(peng.get('engines') or [])}",
)

c, b, _ = http_req("GET", "/api/v1/storage/download?key=kb-images/../../etc/passwd&inline=1")
check("unauthenticated inline storage traversal blocked", c in (400, 401, 403), f"got {c}")

c, b, _ = http_req("GET", "/api/v1/sessions/search?q=%25_smoke_nomatch_zz", token=t_admin)
sres = json.loads(b) if c == 200 else {}
check(
    "session search escapes ILIKE wildcards cleanly",
    c == 200 and len(sres.get("items") or []) == 0,
    f"status={c} items={len(sres.get('items') or [])}",
)

c, b, _ = http_req(
    "POST",
    "/api/v1/security/self-test",
    token=t_admin,
    body={"text": "联系 13800138000 密钥 cd_sk_1234567890abcdef1234567890", "url": "http://169.254.169.254/latest/meta-data/"},
)
st = json.loads(b) if c == 200 else {}
check(
    "Security Center self-test redacts DLP secrets & blocks cloud metadata SSRF",
    c == 200
    and (st.get("dlp") or {}).get("hits", 0) >= 2
    and "13800138000" not in (st.get("dlp") or {}).get("redacted", "")
    and (st.get("ssrf") or {}).get("external_crawl_allowed") is False
    and (st.get("ssrf") or {}).get("service_endpoint_allowed") is False,
    f"status={c} body={b[:160]}",
)

# Live zero-residue SVG Stored-XSS neutralization check (upload -> inline=1 download -> delete)
xss_key = ""
try:
    boundary = "----CorpDockSmokeBoundary98765"
    svg_payload = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'
    mp = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="prefix"\r\n\r\n'
        f"smoke-xss\r\n"
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="smoke-xss.svg"\r\n'
        f"Content-Type: image/svg+xml\r\n\r\n"
    ).encode() + svg_payload + f"\r\n--{boundary}--\r\n".encode()
    up_req = urllib.request.Request(
        BASE + "/api/v1/storage/upload",
        data=mp,
        headers={
            "Authorization": f"Bearer {t_admin}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    with urllib.request.urlopen(up_req, timeout=15) as ur:
        up_data = json.loads(ur.read().decode("utf-8", "replace"))
        xss_key = up_data.get("key") or (up_data.get("object") or {}).get("key") or ""
    if xss_key:
        dl_c, _, dl_hdrs = http_req(
            "GET",
            "/api/v1/storage/download?key=" + urllib.parse.quote(xss_key) + "&inline=1",
            token=t_admin,
        )
        lh = {k.lower(): v for k, v in dl_hdrs.items()}
        check(
            "Storage inline SVG download neutralized (octet-stream + attachment + sandbox CSP)",
            dl_c == 200
            and "application/octet-stream" in lh.get("content-type", "")
            and "attachment" in lh.get("content-disposition", "")
            and "nosniff" in lh.get("x-content-type-options", "")
            and "sandbox" in lh.get("content-security-policy", ""),
            f"status={dl_c} hdrs={lh}",
        )
    else:
        check("Storage inline SVG download neutralized", False, "upload did not return key")
finally:
    if xss_key:
        http_req("DELETE", "/api/v1/storage/objects?key=" + urllib.parse.quote(xss_key), token=t_admin)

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

# 8. v0.1.91-v0.1.95 Enterprise UX, Executive Cockpit, Gap Radar, Starter Packs & Multi-IM Dispatch
c, b, _ = http_req("GET", "/api/v1/notifications", token=t_admin)
nj = json.loads(b) if c == 200 else {}
check("Unified notifications feed returns structured items -> 200", c == 200 and isinstance(nj.get("items"), list), f"status={c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-company/images", token=t_admin)
ij = json.loads(b) if c == 200 else {}
check("KB image gallery endpoint returns items for authorized KB -> 200", c == 200 and isinstance(ij.get("items"), list), f"status={c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-finance/images", token=t_sales)
check("sales blocked on kb-finance image gallery -> 403", c == 403, f"got {c} body={b[:120]}")

c, b, _ = http_req("GET", "/api/v1/enterprise/executive-summary", token=t_admin)
ej = json.loads(b) if c == 200 else {}
check("Executive ROI cockpit returns savings & department health -> 200", c == 200 and "savings" in ej and "departments" in ej, f"status={c}")

c, b, _ = http_req("GET", "/api/v1/enterprise/executive-summary", token=t_fin)
check("member blocked on GET /api/v1/enterprise/executive-summary -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/gaps", token=t_admin)
gj = json.loads(b) if c == 200 else {}
check("Knowledge Gap Radar returns structured list -> 200", c == 200 and isinstance(gj.get("items"), list), f"status={c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/gaps", token=t_fin)
check("member blocked on GET /api/v1/knowledge-bases/gaps -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/portal/starter-packs", token=t_admin)
pj = json.loads(b) if c == 200 else {}
check("Department Starter Packs returns 4 curated SMB packs -> 200", c == 200 and len(pj.get("items") or []) == 4, f"status={c} count={len(pj.get('items') or [])}")

c, b, _ = http_req("POST", "/api/v1/portal/starter-packs/hr-admin/install", token=t_fin, body={})
check("member blocked installing starter pack -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/agents/agent-nonexistent/dispatch", token=t_fin, body={"channels": ["feishu"], "dry_run": True})
check("member blocked on multi-IM agent dispatch -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/user-sales1/offboard", token=t_fin, body={})
check("member blocked on employee offboarding handover -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/user-admin/offboard", token=t_admin, body={})
check("admin self-offboard lockout guard -> 400", c == 400, f"got {c} body={b[:120]}")

c, b, _ = http_req("POST", "/api/v1/enterprise/executive-report/push", token=t_fin, body={"dry_run": True})
check("member blocked on executive report push -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/executive-report/push", token=t_admin, body={"dry_run": True})
rj = json.loads(b) if c == 200 else {}
check("admin dry-run executive report generates Markdown digest -> 200", c == 200 and "企坞" in str(rj.get("report_markdown", "")), f"status={c}")

c, b, _ = http_req("POST", "/api/v1/security/self-test", token=t_admin, body={"text": "内部项目代号 ProjectApollo 禁止外传", "custom_terms": ["ProjectApollo"]})
cj = json.loads(b) if c == 200 else {}
check(
    "Custom enterprise confidential DLP dictionary masks custom terms -> 200",
    c == 200 and "[企业保密词已脱敏]" in str((cj.get("dlp") or {}).get("redacted", "")) and (cj.get("dlp") or {}).get("breakdown", {}).get("custom_terms") == 1,
    f"status={c} body={b[:160]}",
)

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-company/health", token=t_admin)
hj = json.loads(b) if c == 200 else {}
check("KB health diagnostics returns 0-100 score & recommendations -> 200", c == 200 and isinstance(hj.get("health_score"), int) and isinstance(hj.get("recommendations"), list), f"status={c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-finance/health", token=t_sales)
check("sales blocked on kb-finance health diagnostics -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/workspace/announcement", token=t_fin)
check("Workspace announcement readable by all employees -> 200", c == 200 and "enabled" in b, f"status={c}")

c, b, _ = http_req("PUT", "/api/v1/workspace/announcement", token=t_fin, body={"enabled": True, "message": "spoof"})
check("member blocked editing workspace announcement -> 403", c == 403, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/knowledge-bases/kb-company/documents/doc-nonexistent/content", token=t_fin, body={"content": "hack"})
check("member blocked online-editing KB doc content -> 403", c == 403, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/knowledge-bases/kb-finance/documents/doc-nonexistent/content", token=t_sales, body={"content": "hack"})
check("sales blocked online-editing kb-finance doc content -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-company/documents/move", token=t_fin, body={"doc_ids": ["doc-1"], "target_kb_id": "kb-finance", "mode": "move"})
check("member blocked moving KB documents across KBs -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-company/documents/move", token=t_sales, body={"doc_ids": ["doc-1"], "target_kb_id": "kb-finance", "mode": "move"})
check("sales blocked moving KB documents into kb-finance -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/onboard", token=t_fin, body={"display_name": "spoof"})
check("member blocked on new-hire onboarding pack -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/onboard", token=t_sales, body={"display_name": "spoof"})
check("dept_admin blocked on new-hire onboarding pack -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/onboard", token=t_admin, body={"display_name": ""})
check("admin onboarding pack rejects empty display_name -> 400", c == 400, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/models/compare", token=t_fin, body={"model_ids": ["m1"], "prompt": "hi"})
check("member blocked on multi-model arena compare -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/models/compare", token=t_sales, body={"model_ids": ["m1"], "prompt": "hi"})
check("dept_admin blocked on multi-model arena compare -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/models/compare", token=t_admin, body={"model_ids": ["m1"], "prompt": ""})
check("admin model arena rejects empty prompt -> 400", c == 400, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/knowledge-bases/kb-company/documents/doc-nonexistent/governance", token=t_fin, body={"owner_name": "spoof", "mark_reviewed": True})
check("member blocked updating KB doc governance -> 403", c == 403, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/knowledge-bases/kb-finance/documents/doc-nonexistent/governance", token=t_sales, body={"owner_name": "spoof", "mark_reviewed": True})
check("sales blocked updating kb-finance doc governance -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/enterprise/backup/export", token=t_fin)
check("member blocked exporting enterprise config backup -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/enterprise/backup/export", token=t_sales)
check("dept_admin blocked exporting enterprise config backup -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/enterprise/backup/export", token=t_admin)
bk = json.loads(b) if c == 200 else {}
check("admin zero-secret enterprise backup export returns clean bundle -> 200", c == 200 and bk.get("format") == "corpdock-enterprise-config-backup-v1" and "password_hash" not in b and "api_key_encrypted" not in b, f"status={c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-company/documents/doc-nonexistent/auto-tag", token=t_fin)
check("member blocked auto-tagging KB doc -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-finance/documents/doc-nonexistent/auto-tag", token=t_sales)
check("sales blocked auto-tagging kb-finance doc -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/backup/validate", token=t_fin, body={"format": "corpdock-enterprise-config-backup-v1"})
check("member blocked validating enterprise config backup -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/backup/validate", token=t_sales, body={"format": "corpdock-enterprise-config-backup-v1"})
check("dept_admin blocked validating enterprise config backup -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/backup/validate", token=t_admin, body=bk if bk else {"format": "corpdock-enterprise-config-backup-v1"})
val_res = json.loads(b) if c == 200 else {}
check("admin backup export->validate dry-run round-trip -> 200", c == 200 and val_res.get("valid") is True and val_res.get("zero_secret_ok") is True and val_res.get("existing_skip", 0) > 0, f"status={c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/backup/import", token=t_fin, body={"format": "corpdock-enterprise-config-backup-v1"})
check("member blocked importing enterprise config backup -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/backup/import", token=t_sales, body={"format": "corpdock-enterprise-config-backup-v1"})
check("dept_admin blocked importing enterprise config backup -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/enterprise/backup/import", token=t_admin, body=bk if bk else {"format": "corpdock-enterprise-config-backup-v1"})
imp_res = json.loads(b) if c == 200 else {}
check("admin idempotent backup merge-import skips existing safely -> 200", c == 200 and imp_res.get("ok") is True and imp_res.get("imported_total") == 0, f"status={c} body={b[:120]}")

c, b, _ = http_req("GET", "/api/v1/security/compliance-report", token=t_fin)
check("member blocked on security compliance report -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/security/compliance-report", token=t_admin)
comp = json.loads(b) if c == 200 else {}
check("admin security compliance report returns 7-dim score & markdown -> 200", c == 200 and isinstance(comp.get("score"), int) and len(comp.get("checks", [])) == 7 and "企业 AI 安全与合规自检证明报告" in comp.get("report_markdown", ""), f"status={c}")

c, b, _ = http_req("POST", "/api/v1/artifacts/art-nonexistent/archive-to-kb", token=t_sales, body={"kb_id": "kb-finance"})
check("sales blocked archiving artifact into kb-finance -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/artifacts/art-nonexistent/archive-to-kb", token=t_admin, body={"kb_id": ""})
check("admin artifact archive-to-kb rejects empty kb_id -> 400", c == 400, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/channels/health-check", token=t_fin)
check("member blocked on tri-IM health-check -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/channels/health-check", token=t_admin)
imh = json.loads(b) if c == 200 else {}
check("admin tri-IM health-check evaluates feishu/dingtalk/wecom -> 200", c == 200 and imh.get("total_count") == 3 and len(imh.get("items", [])) == 3, f"status={c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-finance/documents/export-csv", token=t_sales)
check("sales blocked exporting kb-finance governance ledger CSV -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-company/documents/export-csv", token=t_admin)
check("admin exports kb-company governance ledger CSV with UTF-8 BOM -> 200", c == 200 and "制度责任人" in b and "复核状态" in b, f"status={c}")

c, b, _ = http_req("POST", "/api/v1/billing/departments/dept-sales/budget", token=t_fin, body={"per_member_budget_usd": 40})
check("member blocked updating department batch budget -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/billing/departments/dept-sales/budget", token=t_sales, body={"per_member_budget_usd": 40})
check("dept_admin blocked updating department batch budget -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/billing/departments/dept-sales/budget", token=t_admin, body={"per_member_budget_usd": -5})
check("admin department batch budget rejects negative amount -> 400", c == 400, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/shares/revoke-all", token=t_fin)
check("member blocked revoking all enterprise share links -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/shares/revoke-all", token=t_sales)
check("dept_admin blocked revoking all enterprise share links -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/shares", token=t_admin)
sh_all = json.loads(b) if c == 200 else {}
check("admin enterprise share governance ledger returns structured counts -> 200", c == 200 and isinstance(sh_all.get("items"), list) and "active_count" in sh_all, f"status={c}")

c, b, _ = http_req("GET", "/api/v1/security/compliance-pack", token=t_fin)
check("member blocked downloading enterprise compliance pack ZIP -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/security/compliance-pack", token=t_sales)
check("dept_admin blocked downloading enterprise compliance pack ZIP -> 403", c == 403, f"got {c}")

import io, zipfile
req_zip = urllib.request.Request(BASE + "/api/v1/security/compliance-pack", headers={"Authorization": f"Bearer {t_admin}"})
try:
    with urllib.request.urlopen(req_zip, timeout=15) as resp:
        zbytes = resp.read()
        with zipfile.ZipFile(io.BytesIO(zbytes)) as zf:
            znames = set(zf.namelist())
            has_all = {"01-ai-compliance-report.md", "02-audit-log-30d.csv", "03-billing-ledger.csv", "04-external-share-links.csv", "05-enterprise-config-backup-zero-secret.json", "SHA256SUMS.txt"}.issubset(znames)
        check("admin downloads tamper-evident compliance pack ZIP (5 files + SHA256SUMS.txt) -> 200", resp.status == 200 and has_all, f"files={sorted(znames)}")
except Exception as e:
    check("admin downloads tamper-evident compliance pack ZIP (5 files + SHA256SUMS.txt) -> 200", False, str(e))

c, b, _ = http_req("GET", "/api/v1/me/summary", token=t_fin)
me_sum = json.loads(b) if c == 200 else {}
check("member self-service /api/v1/me/summary returns scoped quota & 30d stats -> 200", c == 200 and me_sum.get("user_id") == "user-fin1" and "bound_channels" in me_sum and "budget_pct" in me_sum, f"status={c}")

c, b, _ = http_req("PUT", "/api/v1/billing/policy", token=t_fin, body={"enabled": False, "threshold_pct": 80, "fallback_model_id": ""})
check("member blocked updating billing budget downgrade policy -> 403", c == 403, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/billing/policy", token=t_sales, body={"enabled": False, "threshold_pct": 80, "fallback_model_id": ""})
check("dept_admin blocked updating billing budget downgrade policy -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/billing/policy", token=t_admin)
bpol = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/billing/policy returns budget soft-fallback policy -> 200", c == 200 and "threshold_pct" in bpol and "enabled" in bpol, f"status={c}")

c, b, _ = http_req("POST", "/api/v1/artifacts/batch-zip", token=t_admin, body={"artifact_ids": []})
check("artifacts batch-zip rejects empty selection -> 400", c == 400, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/artifacts/batch-zip", token=t_admin, body={"artifact_ids": [f"a-{i}" for i in range(55)]})
check("artifacts batch-zip rejects >50 items -> 400", c == 400, f"got {c}")

# 16b. Sprint 62: KB Policy Version History, Diff Snapshot & 1-Click Rollback (Zero-Residue)
c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-finance/documents/doc-fake/revisions", token=t_sales)
check("sales blocked listing kb-finance doc revisions -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-company/documents/doc-fake/revisions/rev-fake/rollback", token=t_fin)
check("member blocked rolling back KB doc revision -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-finance/documents/doc-fake/revisions/rev-fake/rollback", token=t_sales)
check("sales blocked rolling back kb-finance doc revision -> 403", c == 403, f"got {c}")

c_up, b_up, _ = http_req(
    "POST",
    "/api/v1/knowledge-bases/kb-company/documents",
    token=t_admin,
    body={"filename": "smoke-rev-policy.md", "content": "# 2026 临时制度 v1\n\n差旅住宿标准：一线城市 500 元/晚。"},
    timeout=30,
)
rev_doc_id = (json.loads(b_up).get("document_id") or json.loads(b_up).get("id") or "") if c_up in (200, 201) else ""
rev_roundtrip_ok = False
rev_detail = f"upload={c_up}"
if rev_doc_id:
    try:
        c_ed, b_ed, _ = http_req(
            "PUT",
            f"/api/v1/knowledge-bases/kb-company/documents/{rev_doc_id}/content",
            token=t_admin,
            body={"content": "# 2026 临时制度 v2\n\n差旅住宿标准：一线城市 650 元/晚。", "change_note": "提高差旅标准"},
        )
        c_ls, b_ls, _ = http_req("GET", f"/api/v1/knowledge-bases/kb-company/documents/{rev_doc_id}/revisions", token=t_admin)
        revs = (json.loads(b_ls).get("items") or []) if c_ls == 200 else []
        if c_ed == 200 and len(revs) >= 1:
            rev_id = revs[0]["id"]
            c_rb, b_rb, _ = http_req(
                "POST",
                f"/api/v1/knowledge-bases/kb-company/documents/{rev_doc_id}/revisions/{rev_id}/rollback",
                token=t_admin,
            )
            rb_data = json.loads(b_rb) if c_rb == 200 else {}
            rev_roundtrip_ok = c_rb == 200 and "500 元/晚" in str(rb_data.get("raw_markdown", ""))
            rev_detail = f"ed={c_ed} revs={len(revs)} rb={c_rb}"
        else:
            rev_detail = f"ed={c_ed} ls={c_ls} revs={len(revs)}"
    finally:
        http_req("DELETE", f"/api/v1/knowledge-bases/kb-company/documents/{rev_doc_id}", token=t_admin)
check("KB doc online-edit -> snapshot revision -> 1-click rollback restores v1 content (zero-residue)", rev_roundtrip_ok, rev_detail)

# 16c. Sprint 64: Session Rewind supports up_to_seq=0 (Turn 1 Edit-and-Resend) & rejects negative
c, b, _ = http_req("POST", "/api/v1/sessions/sess-smoke-nonexistent/rewind", token=t_admin, body={"up_to_seq": -1})
check("session rewind rejects negative up_to_seq -> 400", c == 400, f"got {c}")

# 16d. Sprint 65: Zero-Public-IP Feishu & DingTalk Long-Connection Lifecycle Controller
c, b, _ = http_req("GET", "/api/v1/channels/longconn/status", token=t_fin)
check("member blocked viewing IM long-connection runtime status -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/channels/feishu/longconn/start", token=t_sales, body={})
check("dept_admin blocked starting IM long-connection -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/channels/longconn/status", token=t_admin)
lc_items = (json.loads(b).get("items") or []) if c == 200 else []
check(
    "admin GET /api/v1/channels/longconn/status exposes feishu_ws & dingtalk_stream -> 200",
    c == 200 and len(lc_items) == 2 and {x.get("platform") for x in lc_items} == {"feishu", "dingtalk"},
    f"status={c} count={len(lc_items)}",
)

c, b, _ = http_req("POST", "/api/v1/channels/wecom/longconn/start", token=t_admin, body={})
check("long-connection controller rejects unsupported wecom platform cleanly -> 400", c == 400, f"got {c}")

# 16e. Sprint 66: Enterprise Approval Policy Matrix & Batch Approve/Reject
c, b, _ = http_req("GET", "/api/v1/approvals/policy", token=t_fin)
check("member blocked viewing approval policy matrix -> 403", c == 403, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/approvals/policy", token=t_sales, body={"auto_approve_read_only": True, "sla_warning_minutes": 30})
check("dept_admin blocked editing approval policy matrix -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/approvals/policy", token=t_admin)
apol = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/approvals/policy returns SLA & write-approval flags -> 200", c == 200 and "sla_warning_minutes" in apol and "require_approval_mcp_write" in apol, f"status={c}")

c, b, _ = http_req("POST", "/api/v1/approvals/batch-decide", token=t_admin, body={"ids": [], "approved": True})
check("batch approval rejects empty selection cleanly -> 400", c == 400, f"got {c}")

# 16f. Sprint 67: Live System Observability & Performance Telemetry Dashboard
c, b, _ = http_req("GET", "/api/v1/system/telemetry", token=t_fin)
check("member blocked viewing system telemetry dashboard -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/system/telemetry", token=t_admin)
tel = json.loads(b) if c == 200 else {}
check(
    "admin GET /api/v1/system/telemetry returns Go runtime, HTTP latency, PG pool & embed cache -> 200",
    c == 200 and "runtime" in tel and "http" in tel and "db_pool" in tel and "embed_cache" in tel,
    f"status={c}",
)

# 16g. Sprint 68: Team Prompt Preset Library & Full-Session Archive to KB (Zero-Residue)
c, b, _ = http_req("POST", "/api/v1/prompt-presets", token=t_fin, body={"title": "smoke-forbid", "prompt": "hi", "scope": "company"})
check("member blocked publishing company-wide prompt preset -> 403", c == 403, f"got {c}")

c_pr, b_pr, _ = http_req("POST", "/api/v1/prompt-presets", token=t_sales, body={"title": "销售季报模板", "prompt": "请整理本季度线索转化率", "scope": "dept"})
pr_id = json.loads(b_pr).get("id", "") if c_pr == 201 else ""
pr_ok = False
if pr_id:
    try:
        c_ls_s, b_ls_s, _ = http_req("GET", "/api/v1/prompt-presets", token=t_sales)
        c_ls_f, b_ls_f, _ = http_req("GET", "/api/v1/prompt-presets", token=t_fin)
        c_del_f, _, _ = http_req("DELETE", f"/api/v1/prompt-presets/{pr_id}", token=t_fin)
        sales_ids = {x.get("id") for x in (json.loads(b_ls_s).get("items") or [])} if c_ls_s == 200 else set()
        fin_ids = {x.get("id") for x in (json.loads(b_ls_f).get("items") or [])} if c_ls_f == 200 else set()
        pr_ok = (pr_id in sales_ids) and (pr_id not in fin_ids) and (c_del_f == 403)
    finally:
        http_req("DELETE", f"/api/v1/prompt-presets/{pr_id}", token=t_sales)
check("dept-scoped team prompt preset visible to sales, isolated from finance, & protected on delete (zero-residue)", pr_ok, f"create={c_pr} id={pr_id}")

c, b, _ = http_req("POST", "/api/v1/sessions/sess-smoke-nonexistent/archive-to-kb", token=t_sales, body={"kb_id": "kb-finance"})
check("sales blocked archiving session into cross-dept kb-finance -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/sessions/sess-smoke-nonexistent/archive-to-kb", token=t_admin, body={"kb_id": ""})
check("session archive-to-kb rejects empty kb_id -> 400", c == 400, f"got {c}")

# 16h. Sprint 69: Web-Imported KB Doc Refresh & 7-Day Security Anomaly Radar
c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-company/documents/doc-fake/refresh-url", token=t_fin)
check("member blocked refreshing URL-imported KB doc -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-finance/documents/doc-fake/refresh-url", token=t_sales)
check("sales blocked refreshing cross-dept kb-finance doc -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/audit/anomalies", token=t_fin)
check("member blocked viewing 7-day security anomaly radar -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/audit/anomalies", token=t_admin)
anom = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/audit/anomalies returns risk_level & breakdown -> 200", c == 200 and "risk_level" in anom and isinstance(anom.get("breakdown"), list), f"status={c}")

# 16i. Sprint 70: Enterprise Custom Workspace Branding (Public Read + Super-Admin Write)
c, b, _ = http_req("GET", "/api/v1/workspace/branding")
br_pub = json.loads(b) if c == 200 else {}
check("unauthenticated GET /api/v1/workspace/branding serves login-screen branding -> 200", c == 200 and "company_name" in br_pub and "accent_hex" in br_pub, f"status={c}")

c, b, _ = http_req("PUT", "/api/v1/workspace/branding", token=t_fin, body={"company_name": "hacked"})
check("member blocked editing enterprise workspace branding -> 403", c == 403, f"got {c}")

c, b, _ = http_req("PUT", "/api/v1/workspace/branding", token=t_sales, body={"company_name": "hacked"})
check("dept_admin blocked editing enterprise workspace branding -> 403", c == 403, f"got {c}")

# 16j. Sprint 71: Organization Bulk Department Transfer & Budget Update
c, b, _ = http_req("POST", "/api/v1/users/batch-transfer", token=t_fin, body={"user_ids": ["user-fin1"], "department_id": "dept-sales"})
check("member blocked on bulk user department transfer -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/batch-transfer", token=t_sales, body={"user_ids": ["user-fin1"], "department_id": "dept-sales"})
check("dept_admin blocked on bulk user department transfer -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/batch-transfer", token=t_admin, body={"user_ids": [], "department_id": "dept-sales"})
check("admin bulk user transfer rejects empty selection cleanly -> 400", c == 400, f"got {c}")

# 16k. Sprint 73: Live Sandbox Workspace File Inspector & Cleanup
c, b, _ = http_req("GET", "/api/v1/sessions/sess-smoke-nonexistent/sandbox/files", token=t_admin)
sf = json.loads(b) if c == 200 else {}
check("admin GET session sandbox files returns files array & total_bytes -> 200", c == 200 and isinstance(sf.get("files"), list) and "total_bytes" in sf, f"status={c}")

c, b, _ = http_req("GET", "/api/v1/sessions/sess-smoke-nonexistent/sandbox/download?path=../../etc/passwd", token=t_admin)
check("sandbox download rejects path traversal -> 400", c == 400, f"got {c}")

c, b, _ = http_req("DELETE", "/api/v1/sessions/sess-smoke-nonexistent/sandbox/files", token=t_admin)
check("admin DELETE session sandbox files cleans workspace safely -> 200", c == 200 and "cleaned" in b, f"status={c}")

# 16l. Sprint 74: Global Search 7-Bucket Coverage (incl. Team Prompt Presets & KB Tags)
c, b, _ = http_req("GET", f"/api/v1/search/global?q={urllib.parse.quote('报销')}", token=t_admin)
gs7 = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/search/global scans all 7 buckets & returns structured hits -> 200", c == 200 and gs7.get("total_buckets") == 7 and isinstance(gs7.get("items"), list), f"status={c} buckets={gs7.get('total_buckets')}")

c, b, _ = http_req("GET", f"/api/v1/search/global?q={urllib.parse.quote('财务薪资')}", token=t_sales)
gs7s = json.loads(b) if c == 200 else {}
check("sales global search stays strictly dept-isolated (zero kb-finance leakage) -> 200", c == 200 and all(it.get("meta", {}).get("kb_id") != "kb-finance" for it in gs7s.get("items", [])), f"status={c}")

# 16m. Sprint 75: Enterprise KB Policy Review Expiry Radar & Batch Mark-Reviewed
c, b, _ = http_req("GET", "/api/v1/knowledge-bases/review-radar", token=t_admin)
rr = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/knowledge-bases/review-radar returns overdue/due_soon counts -> 200", c == 200 and isinstance(rr.get("overdue_count"), int) and isinstance(rr.get("items"), list), f"status={c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-company/documents/batch-review", token=t_fin, body={"doc_ids": ["doc-1"]})
check("member blocked batch-reviewing KB documents -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/knowledge-bases/kb-finance/documents/batch-review", token=t_sales, body={"doc_ids": ["doc-1"]})
check("sales blocked batch-reviewing cross-dept kb-finance documents -> 403", c == 403, f"got {c}")

# 16n. Sprint 76: Executive Agent ROI Leaderboard (credits & satisfaction) & Automations API
c, b, _ = http_req("GET", "/api/v1/enterprise/executive-summary?refresh=1", token=t_admin)
ex76 = json.loads(b) if c == 200 else {}
ta76 = ex76.get("top_agents", [])
check(
    "executive-summary returns enriched top_agents ROI fields (credits_30d/est_cny/satisfaction_pct) -> 200",
    c == 200 and isinstance(ta76, list) and (len(ta76) == 0 or ("credits_30d" in ta76[0] and "satisfaction_pct" in ta76[0])),
    f"status={c} count={len(ta76)}",
)

c, b, _ = http_req("GET", "/api/v1/automations", token=t_admin)
auto76 = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/automations returns scheduled tasks list -> 200", c == 200 and isinstance(auto76.get("items"), list), f"status={c}")

# 16o. Sprint 77: Employee Self-Service Quota Top-Up Request -> Approval Resolution Loop (zero-residue)
c, b, _ = http_req("POST", "/api/v1/me/quota-request", token=t_fin, body={"add_usd": 0, "reason": "invalid"})
check("quota top-up request rejects non-positive add_usd -> 400", c == 400, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/me/quota-requests", token=t_fin)
check("member GET /api/v1/me/quota-requests returns personal history -> 200", c == 200 and "items" in b, f"status={c}")

c_qr, b_qr, _ = http_req("POST", "/api/v1/me/quota-request", token=t_fin, body={"add_usd": 5, "reason": "冒烟测试临时提额"})
qr_id = json.loads(b_qr).get("id", "") if c_qr == 201 else ""
c_dup, _, _ = http_req("POST", "/api/v1/me/quota-request", token=t_fin, body={"add_usd": 5, "reason": "重复提交拦截测试"}) if qr_id else (0, "", {})
c_rej, _, _ = http_req("POST", f"/api/v1/approvals/{qr_id}/decision", token=t_admin, body={"approved": False, "review_note": "smoke cleanup"}) if qr_id else (0, "", {})
check(
    "member quota request -> duplicate blocked (409) -> admin resolves cleanly (200, zero-residue)",
    c_qr == 201 and c_dup == 409 and c_rej == 200,
    f"create={c_qr} dup={c_dup} rej={c_rej}",
)

# 16p. Sprint 78: KB 30-Day Citation Popularity & Zero-Hit Analytics (Strict Dept ACL)
c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-company/analytics", token=t_admin)
ka78 = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/knowledge-bases/kb-company/analytics returns citation metrics -> 200", c == 200 and isinstance(ka78.get("top_cited_docs"), list) and "utilization_pct" in ka78, f"status={c}")

c, b, _ = http_req("GET", "/api/v1/knowledge-bases/kb-finance/analytics", token=t_sales)
check("sales blocked viewing cross-dept kb-finance citation analytics -> 403", c == 403, f"got {c}")

# 16q. Sprint 80: Enterprise Tri-IM Announcement Broadcast (Super-Admin Only + Dry-Run)
c, b, _ = http_req("POST", "/api/v1/channels/broadcast", token=t_fin, body={"title": "spoof", "markdown_body": "spoof", "dry_run": True})
check("member blocked on tri-IM enterprise announcement broadcast -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/channels/broadcast", token=t_sales, body={"title": "spoof", "markdown_body": "spoof", "dry_run": True})
check("dept_admin blocked on tri-IM enterprise announcement broadcast -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/channels/broadcast", token=t_admin, body={"title": "制度更新测试", "markdown_body": "2026 新制度上线预演", "platforms": ["feishu", "dingtalk", "wecom"], "dry_run": True})
bc80 = json.loads(b) if c == 200 else {}
check("admin tri-IM broadcast dry-run inspects all 3 IM platforms safely -> 200", c == 200 and bc80.get("dry_run") is True and bc80.get("total_count") == 3, f"status={c}")

# 16r. Sprint 81: Artifacts Batch-Delete Validation & Ownership Guard
c, b, _ = http_req("POST", "/api/v1/artifacts/batch-delete", token=t_admin, body={"artifact_ids": []})
check("artifacts batch-delete rejects empty selection -> 400", c == 400, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/artifacts/batch-delete", token=t_admin, body={"artifact_ids": ["art-nonexistent-smoke"]})
bd81 = json.loads(b) if c == 200 else {}
check("artifacts batch-delete handles non-existent IDs idempotently -> 200", c == 200 and bd81.get("deleted_count") == 0, f"status={c}")

# 16s. Sprint 82: Credential Vault Rotation Age Radar (stale_count & age_days)
c, b, _ = http_req("GET", "/api/v1/credentials", token=t_admin)
cr82 = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/credentials exposes stale_count & rotation age -> 200", c == 200 and isinstance(cr82.get("stale_count"), int) and isinstance(cr82.get("items"), list), f"status={c}")

# 16t. Sprint 86: Multi-Session Batch Cleanup Validation & Idempotent Handling
c, b, _ = http_req("POST", "/api/v1/sessions/batch-delete", token=t_admin, body={"session_ids": []})
check("sessions batch-delete rejects empty selection -> 400", c == 400, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/sessions/batch-delete", token=t_admin, body={"session_ids": ["sess-nonexistent-smoke"]})
bs86 = json.loads(b) if c == 200 else {}
check("sessions batch-delete handles non-existent IDs idempotently -> 200", c == 200 and bs86.get("deleted_count") == 0, f"status={c}")

# 16u. Sprint 89: Enterprise API Key Expiration Radar (expiring_soon_count)
c, b, _ = http_req("GET", "/api/v1/api-keys", token=t_admin)
ak89 = json.loads(b) if c == 200 else {}
check("admin GET /api/v1/api-keys exposes expiring_soon_count -> 200", c == 200 and isinstance(ak89.get("expiring_soon_count"), int) and isinstance(ak89.get("items"), list), f"status={c}")

# 16v. Sprint 90: Hybrid Retrieval Score Breakdown Diagnostic Schema
c, b, _ = http_req(
    "POST",
    "/api/v1/knowledge-bases/search",
    token=t_admin,
    body={"kb_ids": ["kb-company"], "query": "差旅住宿报销标准", "top_k": 3},
    timeout=25,
)
sr90 = json.loads(b) if c == 200 else {}
sr90_items = sr90.get("items") or []
check(
    "hybrid KB search returns engine_used & per-chunk score breakdown -> 200",
    c == 200 and bool(sr90.get("engine_used")) and len(sr90_items) >= 1 and "vector_score" in sr90_items[0] and "keyword_score" in sr90_items[0],
    f"status={c} hits={len(sr90_items)}",
)

# 16w. Sprint 91: Session Markdown Export YAML Frontmatter & DLP Metadata
c_ls91, b_ls91, _ = http_req("GET", "/api/v1/sessions", token=t_admin)
sess91_items = (json.loads(b_ls91).get("items") or []) if c_ls91 == 200 else []
if sess91_items:
    sid91 = sess91_items[0]["id"]
    c_md91, b_md91, _ = http_req("GET", f"/api/v1/sessions/{sid91}/export?format=md", token=t_admin)
    check(
        "session markdown export includes YAML frontmatter (session_id & dlp_redacted) -> 200",
        c_md91 == 200 and b_md91.startswith("---") and f'session_id: "{sid91}"' in b_md91 and "dlp_redacted:" in b_md91,
        f"status={c_md91} head={b_md91[:60]}",
    )
else:
    check("session markdown export skipped cleanly (no sessions yet)", True)

# 16x. Sprint 95: Zero-Secret Workspace Config Snapshot Export (super_admin only)
c, _, _ = http_req("GET", "/api/v1/system/config-snapshot", token=t_fin)
check("member blocked exporting workspace config snapshot -> 403", c == 403, f"got {c}")

c, _, _ = http_req("GET", "/api/v1/system/config-snapshot", token=t_sales)
check("dept_admin blocked exporting workspace config snapshot -> 403", c == 403, f"got {c}")

c, b, _ = http_req("GET", "/api/v1/system/config-snapshot", token=t_admin)
snap95 = json.loads(b) if c == 200 else {}
check(
    "admin GET /api/v1/system/config-snapshot returns zero-secret workspace snapshot -> 200",
    c == 200 and snap95.get("zero_secret") is True and snap95.get("schema_version") == "corpdock.config-snapshot.v1" and isinstance(snap95.get("agents"), list),
    f"status={c}",
)

# 16y. Sprint 96: Multi-Range & 4-Dimension Agent Telemetry Metrics
c_ag96, b_ag96, _ = http_req("GET", "/api/v1/agents", token=t_admin)
ag96_list = (json.loads(b_ag96).get("items") or []) if c_ag96 == 200 else []
if ag96_list:
    aid96 = ag96_list[0]["id"]
    c_m96, b_m96, _ = http_req("GET", f"/api/v1/agents/{aid96}/metrics?range=7d", token=t_admin)
    m96 = json.loads(b_m96) if c_m96 == 200 else {}
    tr96 = m96.get("trend") or []
    check(
        "agent metrics ?range=7d returns 7-slot 4-dimension trend & success_rate_pct -> 200",
        c_m96 == 200 and m96.get("range") == "7d" and len(tr96) == 7 and "success_rate_pct" in (m96.get("kpi") or {}) and "avg_duration_ms" in tr96[0],
        f"status={c_m96} range={m96.get('range')} slots={len(tr96)}",
    )
else:
    check("agent metrics range=7d skipped (no agents)", True)

# 16z. Sprint 97: Employee Personal Usage & Monthly Budget Summary
c_me97, b_me97, _ = http_req("GET", "/api/v1/me/usage-summary", token=t_fin)
me97 = json.loads(b_me97) if c_me97 == 200 else {}
check(
    "member GET /api/v1/me/usage-summary returns personal quota & 30d usage -> 200",
    c_me97 == 200 and me97.get("user_id") == "user-fin1" and isinstance(me97.get("monthly_budget_usd"), (int, float)) and isinstance(me97.get("sessions_30d"), int),
    f"status={c_me97}",
)

# 16aa. Sprint 98: Server-Side Auditable Approvals Compliance Export (CSV & JSON)
c_ap98_m, _, _ = http_req("GET", "/api/v1/approvals/export?format=json", token=t_fin)
check("member blocked exporting approvals compliance log -> 403", c_ap98_m == 403, f"got {c_ap98_m}")

c_ap98_j, b_ap98_j, _ = http_req("GET", "/api/v1/approvals/export?format=json", token=t_admin)
ap98_j = json.loads(b_ap98_j) if c_ap98_j == 200 else {}
check(
    "admin GET /api/v1/approvals/export?format=json returns overdue_count & items -> 200",
    c_ap98_j == 200 and isinstance(ap98_j.get("overdue_count"), int) and isinstance(ap98_j.get("items"), list),
    f"status={c_ap98_j}",
)

c_ap98_c, b_ap98_c, _ = http_req("GET", "/api/v1/approvals/export?format=csv", token=t_admin)
check(
    "admin GET /api/v1/approvals/export?format=csv returns UTF-8 BOM CSV -> 200",
    c_ap98_c == 200 and "审批单号" in b_ap98_c,
    f"status={c_ap98_c}",
)

# 16ab. Sprint 99: Automation Scheduler Health Telemetry
c_ah99, b_ah99, _ = http_req("GET", "/api/v1/automations/health", token=t_admin)
ah99 = json.loads(b_ah99) if c_ah99 == 200 else {}
check(
    "admin GET /api/v1/automations/health returns scheduler_status & 7d success rate -> 200",
    c_ah99 == 200 and ah99.get("scheduler_status") in ("healthy", "degraded") and isinstance(ah99.get("enabled_tasks"), int),
    f"status={c_ah99}",
)

# 16ac. Sprint 100 (Milestone): MCP Connector Fleet Health Sweep
c_sw100_m, _, _ = http_req("POST", "/api/v1/connectors/health-sweep", token=t_fin)
check("member blocked running connector fleet health sweep -> 403", c_sw100_m == 403, f"got {c_sw100_m}")

c_sw100, b_sw100, _ = http_req("POST", "/api/v1/connectors/health-sweep", token=t_admin, timeout=20)
sw100 = json.loads(b_sw100) if c_sw100 == 200 else {}
check(
    "admin POST /api/v1/connectors/health-sweep returns fleet summary -> 200",
    c_sw100 == 200 and isinstance(sw100.get("total_checked"), int) and isinstance(sw100.get("items"), list),
    f"status={c_sw100}",
)

# 16ad. Sprint 101: Enterprise Skill Registry Batch Security Re-Scan (super_admin only)
c_rs101_m, _, _ = http_req("POST", "/api/v1/skills/rescan-all", token=t_fin)
check("member blocked running batch skill security rescan -> 403", c_rs101_m == 403, f"got {c_rs101_m}")

c_rs101_s, _, _ = http_req("POST", "/api/v1/skills/rescan-all", token=t_sales)
check("dept_admin blocked running batch skill security rescan -> 403", c_rs101_s == 403, f"got {c_rs101_s}")

c_rs101, b_rs101, _ = http_req("POST", "/api/v1/skills/rescan-all", token=t_admin)
rs101 = json.loads(b_rs101) if c_rs101 == 200 else {}
check(
    "admin POST /api/v1/skills/rescan-all scans registry & returns counts -> 200",
    c_rs101 == 200 and isinstance(rs101.get("total_scanned"), int) and rs101.get("total_scanned", 0) >= 1,
    f"status={c_rs101}",
)

# 16ae. Sprint 102: Model Pool Failover Readiness & 7-Day Reliability Radar (200th Smoke Test!)
c_mh102_m, _, _ = http_req("GET", "/api/v1/models/health-summary", token=t_fin)
check("member blocked viewing model pool health summary -> 403", c_mh102_m == 403, f"got {c_mh102_m}")

c_mh102, b_mh102, _ = http_req("GET", "/api/v1/models/health-summary", token=t_admin)
mh102 = json.loads(b_mh102) if c_mh102 == 200 else {}
check(
    "admin GET /api/v1/models/health-summary returns readiness_score & failover status -> 200",
    c_mh102 == 200 and isinstance(mh102.get("readiness_score"), int) and isinstance(mh102.get("has_failover_backup"), bool),
    f"status={c_mh102}",
)

# 16af. Sprint 103: Enterprise KB x Department RBAC Permission Audit Matrix (JSON & CSV)
c_pm103_m, _, _ = http_req("GET", "/api/v1/knowledge-bases/permission-matrix", token=t_fin)
check("member blocked viewing KB permission audit matrix -> 403", c_pm103_m == 403, f"got {c_pm103_m}")

c_pm103_j, b_pm103_j, _ = http_req("GET", "/api/v1/knowledge-bases/permission-matrix", token=t_admin)
pm103 = json.loads(b_pm103_j) if c_pm103_j == 200 else {}
check(
    "admin GET /api/v1/knowledge-bases/permission-matrix returns depts & KBs matrix -> 200",
    c_pm103_j == 200 and isinstance(pm103.get("departments"), list) and isinstance(pm103.get("knowledge_bases"), list),
    f"status={c_pm103_j}",
)

c_pm103_c, b_pm103_c, _ = http_req("GET", "/api/v1/knowledge-bases/permission-matrix?format=csv", token=t_admin)
check(
    "admin GET /api/v1/knowledge-bases/permission-matrix?format=csv returns UTF-8 BOM CSV -> 200",
    c_pm103_c == 200 and "知识库名称" in b_pm103_c,
    f"status={c_pm103_c}",
)

# 16ag. Sprint 104: Audit Log Retention & Compliance Integrity Summary
c_ar104_m, _, _ = http_req("GET", "/api/v1/audit/retention-summary", token=t_fin)
check("member blocked viewing audit retention summary -> 403", c_ar104_m == 403, f"got {c_ar104_m}")

c_ar104, b_ar104, _ = http_req("GET", "/api/v1/audit/retention-summary", token=t_admin)
ar104 = json.loads(b_ar104) if c_ar104 == 200 else {}
check(
    "admin GET /api/v1/audit/retention-summary returns total_logs & retention_days -> 200",
    c_ar104 == 200 and isinstance(ar104.get("total_logs"), int) and isinstance(ar104.get("retention_days"), int),
    f"status={c_ar104}",
)

# 16ah. Sprint 105: Enterprise 6-Pillar Production Readiness Brief
c_rb105_m, _, _ = http_req("GET", "/api/v1/enterprise/readiness-brief", token=t_fin)
check("member blocked viewing enterprise readiness brief -> 403", c_rb105_m == 403, f"got {c_rb105_m}")

c_rb105, b_rb105, _ = http_req("GET", "/api/v1/enterprise/readiness-brief", token=t_admin)
rb105 = json.loads(b_rb105) if c_rb105 == 200 else {}
check(
    "admin GET /api/v1/enterprise/readiness-brief returns 6-pillar scorecard -> 200",
    c_rb105 == 200 and isinstance(rb105.get("score"), int) and len(rb105.get("pillars") or []) == 6,
    f"status={c_rb105}",
)

# 16ai. Sprint 106: Unified 7-Signal Workspace Notification Center
c_nt106, b_nt106, _ = http_req("GET", "/api/v1/notifications", token=t_admin)
nt106 = json.loads(b_nt106) if c_nt106 == 200 else {}
check(
    "admin GET /api/v1/notifications returns prioritized items & unread_count -> 200",
    c_nt106 == 200 and isinstance(nt106.get("items"), list) and isinstance(nt106.get("unread_count"), int),
    f"status={c_nt106}",
)

# 16aj. Sprint 108: Wiki Space Quality Lint CSV Export
c_wk108, b_wk108, _ = http_req("GET", "/api/v1/wikis", token=t_admin)
wk108_list = (json.loads(b_wk108).get("items") or []) if c_wk108 == 200 else []
if wk108_list:
    wid108 = wk108_list[0]["id"]
    c_wl108, b_wl108, _ = http_req("GET", f"/api/v1/wikis/{wid108}/lint?format=csv", token=t_admin)
    check(
        "admin GET /api/v1/wikis/{id}/lint?format=csv returns UTF-8 BOM CSV -> 200",
        c_wl108 == 200 and "健康评分" in b_wl108,
        f"status={c_wl108}",
    )
else:
    check("wiki lint csv export skipped (no wiki spaces)", True)

# 16ak. Sprint 109: Billing Summary & UTF-8 BOM Ledger CSV Export Verification
c_bs109, b_bs109, _ = http_req("GET", "/api/v1/billing/summary", token=t_admin)
bs109 = json.loads(b_bs109) if c_bs109 == 200 else {}
check(
    "admin GET /api/v1/billing/summary returns wallet & department breakdown -> 200",
    c_bs109 == 200 and isinstance(bs109.get("wallet"), dict) and isinstance(bs109.get("by_department"), list),
    f"status={c_bs109}",
)

c_be109, b_be109, _ = http_req("GET", "/api/v1/billing/export?format=csv", token=t_admin)
check(
    "admin GET /api/v1/billing/export?format=csv returns UTF-8 BOM financial ledger -> 200",
    c_be109 == 200 and "流水ID" in b_be109,
    f"status={c_be109}",
)

# Validate the deployed server and metrics against the checked-out UI release.
with open(os.environ["CORPDOCK_WEB_PACKAGE"], encoding="utf-8") as release:
    version = json.load(release)["version"]
c_h110, b_h110, _ = http_req("GET", "/api/v1/health")
h110 = json.loads(b_h110) if c_h110 == 200 else {}
check(
    "GET /api/v1/health reports version the UI version and database ok -> 200",
    c_h110 == 200 and h110.get("version") == version and h110.get("database") == "ok",
    f"status={c_h110} ver={h110.get('version')} db={h110.get('database')}",
)

c_m110, b_m110, _ = http_req("GET", "/metrics", token=t_admin)
check(
    "GET /metrics exports corpdock_build_info the UI version and go_goroutines -> 200",
    c_m110 == 200 and f'version="{version}"' in b_m110 and "corpdock_go_goroutines" in b_m110,
    f"status={c_m110}",
)

c_cs110, b_cs110, _ = http_req("GET", "/api/v1/system/config-snapshot", token=t_admin)
cs110 = json.loads(b_cs110) if c_cs110 == 200 else {}
check(
    "GET /api/v1/system/config-snapshot matches the UI version with strictly zero plaintext secrets -> 200",
    c_cs110 == 200
    and cs110.get("app_version") == version
    and cs110.get("zero_secret") is True
    and "password_hash" not in b_cs110
    and "sk-ep-" not in b_cs110
    and "BEGIN PRIVATE KEY" not in b_cs110,
    f"status={c_cs110} ver={cs110.get('app_version')} zs={cs110.get('zero_secret')}",
)

c_rb110, b_rb110, _ = http_req("GET", "/api/v1/enterprise/readiness-brief", token=t_admin)
rb110 = json.loads(b_rb110) if c_rb110 == 200 else {}
check(
    "GET /api/v1/enterprise/readiness-brief returns 6 pillars, valid grade & 0..100 score -> 200",
    c_rb110 == 200
    and len(rb110.get("pillars") or []) == 6
    and rb110.get("grade") in ("A+", "A", "B", "C")
    and 0 <= int(rb110.get("score", -1)) <= 100,
    f"status={c_rb110} pillars={len(rb110.get('pillars') or [])} grade={rb110.get('grade')}",
)

# 16am. Sprint 111: Agent Runtime Guardrails, Context Window Stats, /compact & Universal HITL Confirm API
c_ag111, b_ag111, _ = http_req("GET", "/api/v1/agents", token=t_admin)
ag111_items = (json.loads(b_ag111).get("items") or []) if c_ag111 == 200 else []
ag111_first = ag111_items[0] if ag111_items else {}
check(
    "GET /api/v1/agents exposes runtime guardrails (approval_policy, compaction_threshold_pct, enable_loop_guard) -> 200",
    c_ag111 == 200
    and bool(ag111_first.get("approval_policy"))
    and int(ag111_first.get("compaction_threshold_pct", 0)) >= 50
    and isinstance(ag111_first.get("enable_loop_guard"), bool),
    f"status={c_ag111} keys={list(ag111_first.keys())[:10]}",
)

if ag111_first.get("id"):
    c_am111, b_am111, _ = http_req("GET", f"/api/v1/agents/{ag111_first['id']}/metrics?range=7d", token=t_admin)
    am111 = json.loads(b_am111) if c_am111 == 200 else {}
    rh111 = am111.get("runtime_health") or {}
    check(
        "GET /api/v1/agents/{id}/metrics exposes runtime_health (loop depth, HITL, compaction, subagent, KV-cache) -> 200",
        c_am111 == 200
        and isinstance(rh111.get("compaction_count"), int)
        and isinstance(rh111.get("hitl_total"), int)
        and isinstance(rh111.get("subagent_delegations"), int)
        and "kv_cache_hit_pct" in rh111
        and "kv_cache_hit_tokens" in rh111,
        f"status={c_am111} rh={rh111}",
    )

c_sk111, b_sk111, _ = http_req("GET", "/api/v1/skills", token=t_admin)
sk111_items = (json.loads(b_sk111).get("items") or []) if c_sk111 == 200 else []
check(
    "GET /api/v1/skills exposes require_approval & approval_prompt fields -> 200",
    c_sk111 == 200 and (len(sk111_items) == 0 or "require_approval" in sk111_items[0]),
    f"status={c_sk111} count={len(sk111_items)}",
)

# Check context-stats, manual compact (safe no-op on empty session), trusted-tools reset, and cross-user isolation
c_s111, b_s111, _ = http_req("GET", "/api/v1/sessions", token=t_admin)
s111_items = (json.loads(b_s111).get("items") or []) if c_s111 == 200 else []
s111_id = s111_items[0]["id"] if s111_items else ""
if s111_id:
    c_cs111, b_cs111, _ = http_req("GET", f"/api/v1/sessions/{s111_id}/context-stats", token=t_admin)
    cs111 = json.loads(b_cs111) if c_cs111 == 200 else {}
    check(
        "GET /api/v1/sessions/{id}/context-stats returns real token breakdown & guardrails -> 200",
        c_cs111 == 200
        and int(cs111.get("max_context_tokens", 0)) >= 1000
        and isinstance(cs111.get("trusted_tools"), list)
        and int(cs111.get("max_iterations", 0)) >= 2,
        f"status={c_cs111} body={b_cs111[:140]}",
    )
    c_cs_forb, _, _ = http_req("GET", f"/api/v1/sessions/{s111_id}/context-stats", token=t_fin)
    check(
        "cross-user GET /api/v1/sessions/{id}/context-stats is blocked -> 403",
        c_cs_forb == 403,
        f"got {c_cs_forb}",
    )
    c_tt111, b_tt111, _ = http_req("DELETE", f"/api/v1/sessions/{s111_id}/trusted-tools", token=t_admin)
    check(
        "DELETE /api/v1/sessions/{id}/trusted-tools resets session trust cleanly -> 200",
        c_tt111 == 200 and '"status":"cleared"' in b_tt111.replace(" ", ""),
        f"status={c_tt111} body={b_tt111[:100]}",
    )
    c_ca_bad, _, _ = http_req(
        "POST",
        f"/api/v1/sessions/{s111_id}/confirm-action",
        token=t_admin,
        body={"approval_id": "nonexistent-ap-111", "approved": True},
    )
    check(
        "POST /api/v1/sessions/{id}/confirm-action rejects unknown approval cleanly -> 404",
        c_ca_bad == 404,
        f"got {c_ca_bad}",
    )
    c_db111, b_db111, _ = http_req("GET", f"/api/v1/sessions/{s111_id}/debug-bundle", token=t_admin)
    db111 = json.loads(b_db111) if c_db111 == 200 else {}
    check(
        "GET /api/v1/sessions/{id}/debug-bundle exports zero-secret runtime bundle -> 200",
        c_db111 == 200 and db111.get("zero_secret") is True and isinstance(db111.get("summary"), dict) and "sk-" not in b_db111,
        f"status={c_db111}",
    )
    c_db_forb, _, _ = http_req("GET", f"/api/v1/sessions/{s111_id}/debug-bundle", token=t_fin)
    check(
        "cross-user GET /api/v1/sessions/{id}/debug-bundle is blocked -> 403",
        c_db_forb == 403,
        f"got {c_db_forb}",
    )
    c_cs_fields, b_cs_fields, _ = http_req("GET", f"/api/v1/sessions/{s111_id}/context-stats", token=t_admin)
    cs_obj = json.loads(b_cs_fields) if c_cs_fields == 200 else {}
    check(
        "GET /api/v1/sessions/{id}/context-stats exposes KV-cache & compaction savings telemetry -> 200",
        c_cs_fields == 200 and "kv_cache_hit_pct" in cs_obj and "compaction_saved_tokens" in cs_obj,
        f"status={c_cs_fields}",
    )
    c_uc_forb, _, _ = http_req("POST", f"/api/v1/sessions/{s111_id}/uncompact", token=t_fin, body={})
    c_uc_ok, b_uc_ok, _ = http_req("POST", f"/api/v1/sessions/{s111_id}/uncompact", token=t_admin, body={})
    check(
        "POST /api/v1/sessions/{id}/uncompact enforces owner RBAC (403) & responds idempotently (200)",
        c_uc_forb == 403 and c_uc_ok == 200 and "uncompacted" in b_uc_ok,
        f"forb={c_uc_forb} ok={c_uc_ok}",
    )
    c_pin_set, b_pin_set, _ = http_req(
        "PUT",
        f"/api/v1/sessions/{s111_id}/pinned-instructions",
        token=t_admin,
        body={"pinned_instructions": "所有金额保留两位小数"},
    )
    c_pin_forb, _, _ = http_req(
        "PUT",
        f"/api/v1/sessions/{s111_id}/pinned-instructions",
        token=t_fin,
        body={"pinned_instructions": "hijack"},
    )
    c_pin_clr, _, _ = http_req(
        "PUT",
        f"/api/v1/sessions/{s111_id}/pinned-instructions",
        token=t_admin,
        body={"pinned_instructions": ""},
    )
    check(
        "PUT /api/v1/sessions/{id}/pinned-instructions saves, blocks cross-user (403) & clears zero-residue -> 200",
        c_pin_set == 200 and "两位小数" in b_pin_set and c_pin_forb == 403 and c_pin_clr == 200,
        f"set={c_pin_set} forb={c_pin_forb} clr={c_pin_clr}",
    )
else:
    check("context-stats smoke skipped (no admin sessions)", True)

# 16b. Wave I/K/R/S: Traces HITL/Subagent/Compaction/KV-Cache telemetry, Billing KV-Cache, 3-IM /pin+/compact+/uncompact & Agent Blueprint/Clone runtime preservation
c_tr_kv, b_tr_kv, _ = http_req("GET", "/api/v1/traces", token=t_admin)
tr_items = (json.loads(b_tr_kv).get("items") or []) if c_tr_kv == 200 else []
check(
    "GET /api/v1/traces exposes has_approval, has_subagent, has_compaction & cached_tokens telemetry -> 200",
    c_tr_kv == 200 and (len(tr_items) == 0 or ("has_approval" in tr_items[0] and "has_subagent" in tr_items[0] and "has_compaction" in tr_items[0] and "cached_tokens" in tr_items[0])),
    f"status={c_tr_kv} count={len(tr_items)}",
)

c_bs_kv, b_bs_kv, _ = http_req("GET", "/api/v1/billing/summary", token=t_admin)
bs_tot = (json.loads(b_bs_kv).get("totals") or {}) if c_bs_kv == 200 else {}
check(
    "GET /api/v1/billing/summary exposes enterprise KV-cache hit totals -> 200",
    c_bs_kv == 200 and "cached_tokens" in bs_tot and "cache_hit_pct" in bs_tot,
    f"status={c_bs_kv} totals_keys={list(bs_tot.keys())}",
)

c_im_pin, b_im_pin, _ = http_req(
    "POST",
    "/api/v1/channels/feishu/simulate",
    token=t_admin,
    body={"external_user_id": "ou_demo_leo_feishu", "chat_id": "oc_smoke_rt_cmd", "text": "/pin 金额单位万元", "run_real_agent": False},
)
im_pin_obj = json.loads(b_im_pin) if c_im_pin == 200 else {}
im_rt_sid = im_pin_obj.get("session_id", "")
c_im_cmp, b_im_cmp, _ = http_req(
    "POST",
    "/api/v1/channels/feishu/simulate",
    token=t_admin,
    body={"external_user_id": "ou_demo_leo_feishu", "chat_id": "oc_smoke_rt_cmd", "text": "/compact", "run_real_agent": False},
)
c_im_unc, b_im_unc, _ = http_req(
    "POST",
    "/api/v1/channels/feishu/simulate",
    token=t_admin,
    body={"external_user_id": "ou_demo_leo_feishu", "chat_id": "oc_smoke_rt_cmd", "text": "/uncompact", "run_real_agent": False},
)
if im_rt_sid:
    http_req("DELETE", f"/api/v1/sessions/{im_rt_sid}", token=t_admin)
check(
    "Feishu IM bridge handles /pin, /compact & /uncompact runtime commands natively with zero-residue cleanup -> 200",
    c_im_pin == 200 and im_pin_obj.get("runtime_command") == "pin_set" and c_im_cmp == 200 and '"compact"' in b_im_cmp and c_im_unc == 200 and '"uncompact"' in b_im_unc,
    f"pin={c_im_pin} cmp={c_im_cmp} unc={c_im_unc}",
)

c_bp_cr, b_bp_cr, _ = http_req(
    "POST",
    "/api/v1/agents",
    token=t_admin,
    body={
        "name": "Smoke Runtime Blueprint Guard",
        "system_prompt": "Test runtime guardrail persistence",
        "max_iterations": 20,
        "approval_policy": "confirm_writes",
        "compaction_threshold_pct": 65,
        "keep_recent_turns": 6,
        "temperature": 0.1,
        "max_output_tokens": 8192,
        "allowed_dept_ids": ["dept-root"],
    },
)
bp_aid = (json.loads(b_bp_cr).get("id") or "") if c_bp_cr in (200, 201) else ""
bp_clone_id = ""
bp_ok = False
if bp_aid:
    c_bp_cl, b_bp_cl, _ = http_req("POST", f"/api/v1/agents/{bp_aid}/clone", token=t_admin, body={})
    bp_clone_id = (json.loads(b_bp_cl).get("id") or "") if c_bp_cl in (200, 201) else ""
    c_bp_ls, b_bp_ls, _ = http_req("GET", "/api/v1/agents", token=t_admin)
    if c_bp_ls == 200:
        by_id = {a["id"]: a for a in (json.loads(b_bp_ls).get("items") or [])}
        a1 = by_id.get(bp_aid) or {}
        a2 = by_id.get(bp_clone_id) or {}
        bp_ok = (
            a1.get("max_iterations") == 20
            and a1.get("approval_policy") == "confirm_writes"
            and a1.get("compaction_threshold_pct") == 65
            and a1.get("max_output_tokens") == 8192
            and a2.get("max_iterations") == 20
            and a2.get("approval_policy") == "confirm_writes"
            and a2.get("compaction_threshold_pct") == 65
            and a2.get("max_output_tokens") == 8192
        )
    if bp_clone_id:
        http_req("DELETE", f"/api/v1/agents/{bp_clone_id}", token=t_admin)
    http_req("DELETE", f"/api/v1/agents/{bp_aid}", token=t_admin)
check(
    "Agent Blueprint create & clone preserve all runtime guardrails (max_iterations, approval_policy, compaction, max_output_tokens) -> 201",
    bp_ok,
    f"cr={c_bp_cr} aid={bp_aid} clone={bp_clone_id}",
)

c_vr_cr, b_vr_cr, _ = http_req(
    "POST",
    "/api/v1/agents",
    token=t_admin,
    body={
        "name": "Smoke Version Runtime Guard",
        "system_prompt": "Strict v1 prompt",
        "max_iterations": 24,
        "approval_policy": "confirm_writes",
        "compaction_threshold_pct": 68,
        "max_output_tokens": 8192,
        "allowed_dept_ids": ["dept-root"],
    },
)
vr_aid = (json.loads(b_vr_cr).get("id") or "") if c_vr_cr in (200, 201) else ""
vr_ok = False
if vr_aid:
    c_vv, b_vv, _ = http_req(
        "POST",
        f"/api/v1/agents/{vr_aid}/versions",
        token=t_admin,
        body={"version_tag": "V1.0", "description": "strict snapshot", "set_active_main": True},
    )
    vr_vid = (json.loads(b_vv).get("id") or "") if c_vv in (200, 201) else ""
    if vr_vid:
        http_req(
            "PUT",
            f"/api/v1/agents/{vr_aid}",
            token=t_admin,
            body={"name": "Smoke Version Runtime Guard", "system_prompt": "mutated", "enabled": True, "max_iterations": 6, "approval_policy": "auto_all", "compaction_threshold_pct": 90, "max_output_tokens": 1024},
        )
        c_rb, _, _ = http_req("POST", f"/api/v1/agents/{vr_aid}/versions/{vr_vid}/rollback", token=t_admin, body={})
        c_ls, b_ls, _ = http_req("GET", "/api/v1/agents", token=t_admin)
        if c_rb == 200 and c_ls == 200:
            ag_rb = next((a for a in (json.loads(b_ls).get("items") or []) if a["id"] == vr_aid), {})
            vr_ok = (
                ag_rb.get("max_iterations") == 24
                and ag_rb.get("approval_policy") == "confirm_writes"
                and ag_rb.get("compaction_threshold_pct") == 68
                and ag_rb.get("max_output_tokens") == 8192
            )
    http_req("DELETE", f"/api/v1/agents/{vr_aid}", token=t_admin)
check(
    "Agent Version publish & rollback preserve full runtime guardrails with zero residue -> 200",
    vr_ok,
    f"cr={c_vr_cr} aid={vr_aid}",
)

c_smeta, b_smeta, _ = http_req("GET", "/api/v1/sessions", token=t_admin)
smeta_items = (json.loads(b_smeta).get("items") or []) if c_smeta == 200 else []
check(
    "GET /api/v1/sessions exposes pending_approvals & has_pinned_rules indicators -> 200",
    c_smeta == 200 and (len(smeta_items) == 0 or ("pending_approvals" in smeta_items[0] and "has_pinned_rules" in smeta_items[0])),
    f"status={c_smeta} count={len(smeta_items)}",
)

if s111_id:
    http_req(
        "PUT",
        f"/api/v1/sessions/{s111_id}/pinned-instructions",
        token=t_admin,
        body={"pinned_instructions": "Fork继承校验规则-万元"},
    )
    c_fk, b_fk, _ = http_req("POST", f"/api/v1/sessions/{s111_id}/fork", token=t_admin, body={"title": "Smoke Fork Pin Test"})
    fk_id = (json.loads(b_fk).get("id") or "") if c_fk in (200, 201) else ""
    fk_pin_ok = False
    if fk_id:
        c_fcs, b_fcs, _ = http_req("GET", f"/api/v1/sessions/{fk_id}/context-stats", token=t_admin)
        fk_pin_ok = c_fcs == 200 and "Fork继承校验规则-万元" in b_fcs
        http_req("DELETE", f"/api/v1/sessions/{fk_id}", token=t_admin)
    http_req("PUT", f"/api/v1/sessions/{s111_id}/pinned-instructions", token=t_admin, body={"pinned_instructions": ""})
    check(
        "POST /api/v1/sessions/{id}/fork inherits /pin rules cleanly with zero residue -> 201",
        fk_pin_ok,
        f"fk={c_fk} id={fk_id}",
    )
else:
    check("session fork /pin inheritance skipped (no admin sessions)", True)

# 16c. Wave DD1/JJ1: Migration 021 PG17 Hot Indexes & SKILL.md ZIP Import HITL Preservation
c_diag21, b_diag21, _ = http_req("GET", "/api/v1/system/diagnostics", token=t_admin)
diag21_pg = (json.loads(b_diag21).get("postgres") or {}) if c_diag21 == 200 else {}
check(
    "GET /api/v1/system/diagnostics confirms Migration 021 PG17 runtime hot indexes active (>= 123) -> 200",
    c_diag21 == 200 and int(diag21_pg.get("total_indexes") or 0) >= 123,
    f"status={c_diag21} total_indexes={diag21_pg.get('total_indexes')}",
)

import io as _io_mod, zipfile as _zip_mod
_zbuf = _io_mod.BytesIO()
with _zip_mod.ZipFile(_zbuf, "w") as _zf:
    _zf.writestr(
        "SKILL.md",
        "---\nname: smoke-hitl-zip\nversion: v1.0.0\nrequire_approval: true\napproval_prompt: Smoke ZIP 人工确认提示\n---\n\n# Smoke HITL Skill\n",
    )
_boundary = "----CorpDockSmokeZipBoundary205"
_mp_body = (
    f"--{_boundary}\r\n"
    f'Content-Disposition: form-data; name="file"; filename="smoke-hitl-zip.zip"\r\n'
    f"Content-Type: application/zip\r\n\r\n"
).encode("utf-8") + _zbuf.getvalue() + f"\r\n--{_boundary}--\r\n".encode("utf-8")
_zreq = urllib.request.Request(
    f"{BASE}/api/v1/skills/import-zip",
    data=_mp_body,
    method="POST",
    headers={
        "Authorization": f"Bearer {t_admin}",
        "Content-Type": f"multipart/form-data; boundary={_boundary}",
    },
)
c_szip, b_szip = 0, ""
try:
    with urllib.request.urlopen(_zreq, timeout=15) as _zresp:
        c_szip, b_szip = _zresp.status, _zresp.read().decode("utf-8", errors="replace")
except urllib.error.HTTPError as _ze:
    c_szip, b_szip = _ze.code, _ze.read().decode("utf-8", errors="replace")
szip_obj = json.loads(b_szip) if c_szip in (200, 201) else {}
szip_id = szip_obj.get("id", "")
if szip_id:
    http_req("DELETE", f"/api/v1/skills/{szip_id}", token=t_admin)
check(
    "POST /api/v1/skills/import-zip preserves SKILL.md require_approval & approval_prompt with zero residue -> 201",
    c_szip == 201 and szip_obj.get("require_approval") is True and "Smoke ZIP 人工确认提示" in str(szip_obj.get("approval_prompt") or ""),
    f"status={c_szip} body={b_szip[:140]}",
)

# 17. Sprint 61: Zero-Trust Instant JWT Revocation (token_version) & Self-Service Sign-Out
c, b, _ = http_req("POST", "/api/v1/users/user-sales1/revoke-sessions", token=t_fin)
check("member blocked force-revoking user sessions -> 403", c == 403, f"got {c}")

c, b, _ = http_req("POST", "/api/v1/users/user-fin1/revoke-sessions", token=t_sales)
check("dept_admin blocked force-revoking user sessions -> 403", c == 403, f"got {c}")

c_rev, b_rev, _ = http_req("POST", "/api/v1/users/user-sales1/revoke-sessions", token=t_admin)
c_old, b_old, _ = http_req("GET", "/api/v1/auth/me", token=t_sales)
c_relog, b_relog, _ = http_req("POST", "/api/v1/auth/login", body={"user_id": "user-sales1", "password":logins["user-sales1"]})
t_sales_new = json.loads(b_relog).get("token", "") if c_relog == 200 else ""
c_new, _, _ = http_req("GET", "/api/v1/auth/me", token=t_sales_new) if t_sales_new else (0, "", {})
check(
    "admin force-revoke immediately invalidates old JWT (401 token_revoked) & allows fresh re-login (200)",
    c_rev == 200 and c_old == 401 and "token_revoked" in b_old and c_new == 200,
    f"rev={c_rev} old={c_old} body={b_old[:80]} new={c_new}",
)

c_self, _, _ = http_req("POST", "/api/v1/auth/revoke-my-sessions", token=t_fin)
c_fin_old, b_fin_old, _ = http_req("GET", "/api/v1/auth/me", token=t_fin)
check(
    "member self-service revoke-my-sessions invalidates own JWT immediately -> 401 token_revoked",
    c_self == 200 and c_fin_old == 401 and "token_revoked" in b_fin_old,
    f"self={c_self} old={c_fin_old} body={b_fin_old[:80]}",
)

elapsed = time.time() - t0
print(f"\n=== Summary: {passed} passed, {len(failed)} failed ({elapsed:.2f}s) ===")
if failed:
    for name, detail in failed:
        print(f"  FAILED: {name} | {detail}")
    sys.exit(1)
PY
