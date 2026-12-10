# CorpDock（企坞）生产自部署与运维指南（v0.1.9）

CorpDock 专为 **10～100 人中小企业**设计：无需 Kubernetes 集群，单台 Linux / macOS 主机 3 分钟即可启动完整的 6 容器企业 AI Agent 工作台（PostgreSQL 17 + RustFS + WeKnora DocReader + SearXNG + Go Eino Server + React Web）。

---

## 一、 硬件资源规划建议

| 规模档位 | 推荐配置 | 6 容器常驻内存 | 说明 |
| --- | --- | --- | --- |
| 轻量起步（10～30 人） | 2 核 4G ～ 4 核 8G，40G SSD | ~400 MB | 默认关闭外接 LightRAG 与无头浏览器边车，日常流畅运行 |
| 标准生产（30～100 人） | 4 核 16G，100G SSD | ~500 MB + 沙箱峰值 | 支持多员工并发 Docker 沙箱（DuckDB / 中文图表）与大量多模态 PDF |
| 进阶扩展（按需插件） | 额外附加 Compose 边车 | +0.8～2 GB | 可选 `docker-compose.lightrag.yml` 或 `docker-compose.browser.yml` |

---

## 二、 3 分钟极速部署步骤

```bash
# 1. 拉取仓库并初始化环境变量
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env

# 2. 【生产必改】生成随机 32 字节主密钥（用于 AES-256-GCM 凭据加密与 JWT 签发）
openssl rand -hex 32
# 将生成结果填入 .env 中的 CORPDOCK_MASTER_KEY=...
# 同时建议修改 S3_ACCESS_KEY / S3_SECRET_KEY / DOCREADER_AUTH_TOKEN

# 3. 构建离线数据分析沙箱镜像（预装 DuckDB + pandas + 文泉驿中文字体 + Semble）
docker build -t corpdock/sandbox:latest ./sandbox

# 4. 启动全部 6 容器
docker compose up -d --build

# 5. 验证服务健康状态与 PG17 索引就绪
curl -s http://127.0.0.1:8080/api/v1/health | jq
curl -s http://127.0.0.1:8080/api/v1/system/diagnostics | jq
```

访问控制台：`http://<服务器IP>:3000`
1. 进入 **「系统设置 → 模型管理」** 填入企业 BYOK API Key（如 DeepSeek / 通义千问 / OpenAI / 本地 Ollama）并点击 **连通测试**；
2. 进入 **「系统设置 → 组织与三端账号」** 添加员工、分配部门并绑定飞书 / 钉钉 / 企业微信外部账号 ID；
3. 进入 **「知识库」** 上传企业制度 PDF/Word/Excel 或导入 FAQ，自动走 WeKnora DocReader 解析、VLM 识图与 PG17 HNSW 向量索引。

---

## 三、 生产安全加固清单

1. **开启严格登录认证模式**：
   - 本地体验/内网演示默认 `CORPDOCK_AUTH_MODE=optional`（支持左下角一键切换员工身份体验部门隔离）；
   - **生产环境务必设为 `CORPDOCK_AUTH_MODE=required`**，所有业务接口将强制校验 `Authorization: Bearer <HS256 JWT>`，未登录返回 `401`，离职 `disabled` 账号立即全局返回 `403`。
2. **Nginx / Caddy HTTPS 反向代理（SSE 零缓冲关键配置）**：
   如果前端域名走外层反向代理，**务必关闭 SSE 缓冲与 Gzip**，否则流式回复会卡顿整段输出：
   ```nginx
   location /api/ {
       proxy_pass http://127.0.0.1:8080;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_buffering off;
       proxy_cache off;
       gzip off;
       chunked_transfer_encoding on;
       proxy_read_timeout 900s;
   }
   ```
3. **三端 IM 回调地址配置**：
   - 飞书事件与卡片回调：`https://<你的域名>/api/v1/channels/feishu/webhook`（自动响应 `url_verification` 握手与 `X-Lark-Signature` 验签）
   - 钉钉机器人/卡片回调：`https://<你的域名>/api/v1/channels/dingtalk/webhook`（自动校验 `timestamp` + `sign` HMAC-SHA256）
   - 企业微信事件与模板卡片：`https://<你的域名>/api/v1/channels/wecom/webhook`（支持 `GET echostr` 验证、`msg_signature` SHA-1 验签、XML 与 AIBot JSON）
   - 在公网配置前，可直接在 **「系统设置 → IM 与网页嵌入 → 三端 IM 融合实时联调台」** 实弹验证账号映射、离职拦截与审批卡片！

---

## 四、 数据备份、恢复与平滑升级

### 1. 每日定时备份（PostgreSQL 17 + RustFS 对象桶）
```bash
#!/usr/bin/env bash
set -euo pipefail
BACKUP_DIR="/var/backups/corpdock/$(date +%F)"
mkdir -p "$BACKUP_DIR"

# 1) 备份 PostgreSQL 17（含 pgvector 向量、知识图谱、Wiki、会话、审计与计费流水）
docker exec corpdock-postgres pg_dump -U corpdock -Fc corpdock > "$BACKUP_DIR/corpdock_pg17.dump"

# 2) 备份 RustFS S3 卷（上传原件、多模态图表、对话贴图与沙箱产物）
docker run --rm -v corpdock_rustfs_data:/data:ro -v "$BACKUP_DIR:/out" alpine \
  tar czf /out/rustfs_data.tar.gz -C /data .

# 3) 备份 .env（妥善加密保存，CORPDOCK_MASTER_KEY 丢失将无法解密历史加密密钥）
cp .env "$BACKUP_DIR/dot_env.bak" && chmod 600 "$BACKUP_DIR/dot_env.bak"
```

### 2. 从备份恢复 PostgreSQL
```bash
docker exec -i corpdock-postgres pg_restore -U corpdock -d corpdock --clean --if-exists < corpdock_pg17.dump
```

### 3. 版本升级（`v0.1.x` 平滑热升，自动幂等迁移）
```bash
git pull origin main
docker compose up -d --build --no-deps server web
# 如 sandbox/Dockerfile 有更新，顺手重建沙箱镜像：
docker build -t corpdock/sandbox:latest ./sandbox
```
> **提示**：CorpDock 所有数据库迁移（`001`～`009`）均为幂等 `IF NOT EXISTS`，且初始演示数据仅在首次空库写入（`initial_seed_completed`），升级重启绝不会复活管理员已删除的示例智能体或模型。
