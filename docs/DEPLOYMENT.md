# CorpDock（企坞）生产自部署与运维指南（v0.1.205）

CorpDock 专为 **10～100 人中小企业**设计：无需 Kubernetes 集群，单台 Linux / macOS 主机 3 分钟即可启动完整的 6 容器企业 AI 工作台（PostgreSQL 17 + RustFS + 独立多格式文档解析引擎 + SearXNG + Go Eino Server + React/Nginx Web，6/6 容器自带原生 `(healthy)` 健康检查），80 并发 4,000 混合请求压测实测 **`3,364 req/s` · P50 `17.1ms` · 0 错误 · Go 协程 `12→12` 零泄漏**，压测后 `corpdock-server` 仅占 **`49.8 MiB`**，6 容器总内存约 **`819 MiB`**。

---

## 一、 硬件资源规划建议

| 规模档位 | 推荐配置 | 6 容器常驻内存 | 说明 |
| --- | --- | --- | --- |
| 轻量起步（10～30 人） | 2 核 4G ～ 4 核 8G，40G SSD | ~460 MB | `corpdock-server` 仅 ~28 MiB，日常流畅运行 |
| 标准生产（30～100 人） | 4 核 16G，100G SSD | ~500 MB + 沙箱峰值 | 支持多员工并发 Docker 沙箱（DuckDB / 中文图表 / Semble）与大 PDF 解析 |
| 进阶扩展（按需插件） | 额外附加 Compose 边车 | +0.8～2 GB | 可选外接 MinerU / LightRAG / RAGFlow |

---

## 二、 3 分钟极速部署步骤

```bash
# 1. 拉取仓库并初始化环境变量
git clone https://github.com/corpdock-ai/corpdock.git
cd corpdock
cp .env.example .env

# 2. 【生产必改】生成随机 32 字节主密钥（用于 AES-256-GCM 凭据加密与 HS256 JWT 签发）
openssl rand -hex 32
# 将结果写入 .env 的 CORPDOCK_MASTER_KEY=...
# 同时修改 S3_ACCESS_KEY / S3_SECRET_KEY / DOCREADER_AUTH_TOKEN

# 3. 构建离线数据分析沙箱镜像（预装 DuckDB + pandas + 文泉驿中文字体 + Semble）
docker build -t corpdock/sandbox:latest ./sandbox

# 4. 启动全部 6 容器（自动执行全部 21 份 embed.FS 幂等迁移，含运行守卫/HITL/固定规则/热路径索引与 123+ PG17 索引）
make up
# 等价于：docker compose up -d --build

# 5. 一键中文健康体检（含 34 项工具、KV 缓存效率、6 维生产就绪度评分）与 236 项全栈安全冒烟（零残留验收）
make doctor
make smoke
```

启动后访问 `http://<服务器IP>:3000`：
1. 进入 **「系统设置 → 模型管理」** 填入企业 BYOK API Key（DeepSeek / 通义千问 / OpenAI / Ollama）并连通测试；
2. 进入 **「系统设置 → 组织与三端账号」** 为超管和员工设置 PBKDF2 密码、分配部门并绑定飞书 / 钉钉 / 企业微信外部 ID；
3. 进入 **「系统设置 → 系统监控与遥测」** 核对 **6 维生产就绪度评分**、Go 运行态指标，并可随时通过 `GET /api/v1/system/config-snapshot` 一键导出零密钥工作区配置快照用于内部审计与排障。

---

## 三、 生产安全加固清单

1. **开启严格登录认证 + 设置超管密码**：
   - 先在 **「系统设置 → 组织与三端账号」** 为 `user-admin` 设置强密码（服务端采用 120,000 次迭代加盐 PBKDF2-HMAC-SHA256 存库，并自动开启单 IP 15 次 / 5 分钟防暴力破解限流）；
   - 将 `.env` 中 `CORPDOCK_AUTH_MODE=required` 后重启 `server`：所有业务接口强制校验 HS256 Bearer JWT，未登录返回 `401`，离职 `disabled` 员工三端瞬间返回 `403`。
2. **外层 Nginx / Caddy HTTPS 反向代理（SSE & OpenAI 网关关键配置）**：
   登录和公开聊天默认按直连地址限流。使用代理时，在服务端环境变量 `CORPDOCK_TRUSTED_PROXIES` 中只列出可信代理 IP 或专用 CIDR，多个地址用逗号分隔。使用内置 Web 也需设置，否则所有用户共享代理的限流额度。容器重建后应核对地址。不要信任普通客户端所在网段。以下示例假设代理直接面向客户端。
   ```nginx
   location /api/ {
       proxy_pass http://127.0.0.1:8080;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $remote_addr;
       proxy_buffering off;
       proxy_cache off;
       gzip off;
       proxy_read_timeout 900s;
   }
   location /v1/ {
       proxy_pass http://127.0.0.1:8080;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $remote_addr;
       proxy_buffering off;
       proxy_cache off;
       gzip off;
       proxy_read_timeout 900s;
   }
   location = /metrics {
       proxy_pass http://127.0.0.1:8080/metrics;
       # 建议仅向内网 Prometheus 网段放行或携带部门主管以上 Bearer JWT
   }
   ```
3. **三端 IM 回调地址与防重试配置**：
   - 飞书事件与卡片回调：`https://<域名>/api/v1/channels/feishu/webhook?async=1`（2ms 极速应答防止飞书 3 秒超时重试，内置 5 分钟 TTL 幂等去重 + `±5m` 防重放验签 + 多轮上下文 `/new` 重置）
   - 钉钉机器人/卡片回调：`https://<域名>/api/v1/channels/dingtalk/webhook?async=1`（自动校验 `timestamp` + `sign` HMAC-SHA256）
   - 企业微信事件与模板卡片：`https://<域名>/api/v1/channels/wecom/webhook?async=1`（支持 `GET echostr` 验签、`msg_signature` SHA-1、XML 与 AIBot JSON）
4. **Prometheus / Grafana 监控接入**：
   ```yaml
   scrape_configs:
     - job_name: 'corpdock'
       metrics_path: '/metrics'
       static_configs:
         - targets: ['127.0.0.1:3000']
   ```
   导出指标包含：`corpdock_go_goroutines`、`corpdock_go_mem_alloc_bytes`、`corpdock_db_pool_conns`、`corpdock_http_requests_total`、`corpdock_active_agent_runs`、`corpdock_llm_retries_total`、`corpdock_im_events_total`、`corpdock_entities_total` 与 `corpdock_wallet_balance_credits`。

---

## 四、 一键灾备、预检恢复与平滑升级

### 1. 一键在线备份（自带 SHA-256 校验与 14 天自动轮转）
```bash
# 备份 PG17 压缩库 + 运行清单 + SHA256SUMS 到 ./backups/<时间戳>/
make backup
# 或自定义目录与保留天数：
./scripts/backup.sh /var/backups/corpdock 30
```

### 2. 无损预检（Dry-Run）与正式恢复（已实测校验 258 个 PG17 数据库对象）
```bash
# 先校验 SHA-256 与 pg_restore 对象清单（不动线上库！）
./scripts/restore.sh ./backups/<时间戳> --dry-run

# 确认无误后执行正式恢复
./scripts/restore.sh ./backups/<时间戳> --yes
```

### 3. 版本平滑升级（`v0.1.x` 自动幂等迁移）
```bash
git pull origin main
make rebuild
# 若 sandbox/Dockerfile 有更新，顺手重建沙箱镜像：
docker build -t corpdock/sandbox:latest ./sandbox
```
> **保障机制**：所有数据库迁移（`001`～`014` 及未来新增脚本）通过 Go `embed.FS` 自动按序幂等执行；初始演示数据由 `initial_seed_completed` 标记保护，升级重启绝不会复活管理员已删除的示例智能体或配置。
