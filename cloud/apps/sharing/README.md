# Orca Sharing（KT 控制面）

负责 Orca Artifact、Skill、Skill Bundle 和 Bot 的分享元数据、权限、公开链接与下载授权。

## 边界

- **KT Identity**：用户认证、设备会话、workspace 成员与 `/authz/can` 授权。
- **KT 文件服务**：对象内容的读写与健康检查。Sharing 通过 `X-Internal-Token` 调用受信对象接口，凭据只在服务端存在。
- **PostgreSQL**：分享记录、不可变版本、上传会话和下载授权。生产使用独立 `orca_share` schema 的托管 RDS，不使用集群内数据库 Pod/PVC。
- **NewAPI**：只负责模型路由、额度和审计，不参与分享或公开下载。
- **Relay**：独立迁移项。`ORCA_SHARE_RELAY_ENABLED` 默认关闭，未接好 KT Relay 前不会声称支持。

不新建用户密码、角色矩阵、对象存储或另一套 NewAPI 凭据。`service:orca-prod` 不用于真人登录。

## 本地开发

```bash
cd cloud
pnpm install
pnpm --filter @orca-cloud/sharing test
pnpm --filter @orca-cloud/sharing typecheck
pnpm --filter @orca-cloud/sharing build
```

本地默认使用内存对象存储和 SQLite。测试使用真实 Skill、Skill Bundle、Bot 包以及临时 Identity HTTP 服务，不登录真实 KT/Orca 账号。

启动本地服务：

```bash
cd cloud
pnpm --filter @orca-cloud/sharing dev
```

`ORCA_SHARE_STORAGE=memory` 只允许本地开发。生产强制 `kt-file-api` 和 PostgreSQL，缺少依赖、凭据或不可变版本会拒绝启动。

## 生产配置

| 配置 | 说明 |
| --- | --- |
| `KT_IDENTITY_BASE_URL` | Identity 地址，生产为 `https://login.ktyun.cc`。 |
| `ORCA_SHARE_DATABASE_URL` | 托管 PostgreSQL DSN，含 `options=-c search_path=orca_share`，由 Secret 注入。 |
| `ORCA_SHARE_FILE_API_URL` | KT 文件服务集群内地址。 |
| `ORCA_SHARE_FILE_INTERNAL_TOKEN` | 文件服务受信对象接口凭据，由 KTSecret 注入。 |
| `ORCA_SHARE_UPLOAD_ENCRYPTION_KEY` | 32 字节上传与 Artifact 编辑令牌 AES-GCM 密钥，base64 或 hex，由 KTSecret 注入。 |
| `ORCA_SHARE_METRICS_TOKEN` | 公网 `/metrics` 独立 Bearer，由 KTSecret 注入。 |
| `ORCA_SHARE_API_ORIGIN` | 管理 API 入口 `https://orca-cloud.ktyun.cc`。 |
| `ORCA_SHARE_PUBLIC_ORIGIN` | 公开内容入口 `https://orca-share.ktyun.cc`。 |
| `ORCA_SHARE_VERSION` | 不可变镜像版本，不允许 `dev`。 |
| `ORCA_SHARE_RELAY_ENABLED` | 只有完成独立 Relay 验证后才允许打开。 |

`ORCA_SHARE_API_ORIGIN` 与 `ORCA_SHARE_PUBLIC_ORIGIN` 必须不同源，避免公开 HTML 与账户管理 API 共享浏览器信任边界。

## 授权与内容安全

- Identity 的 `ORCA_USER` 只定义 `orca:share` 与 `orca:relay` 能力，必须显式授予灰度账号；登录本身不会获得分享权限。
- Artifact 支持幂等创建、更新、撤销、过期和 owner 隔离。默认有效期 30 天。
- 上传会话 10 分钟过期，幂等重试返回同一上传令牌；Artifact 幂等重试同样返回原编辑令牌。数据库只保存令牌密文与哈希，重试不会使另一并发响应的令牌失效。
- Skill、Skill Bundle 和 Bot 必须通过原仓库的归档、路径、内容摘要与 manifest 校验，版本不可覆盖。
- 原 HTML 使用独立公开域与 sandbox CSP；Markdown 禁止原始 HTML，链接只允许白名单协议。
- 下载授权 5 分钟过期，撤销后公开读取和下载都失效。对象内容和元数据不随退出登录自动删除。
- 所有写入均要求 Identity 鉴权与授权；Profile 头只用于一致性检查，不是身份来源。

## 构建与 ACK

从仓库根目录构建。macOS 本地使用 Apple Container；其他 OCI CI 可使用同一 Dockerfile：

```bash
container build -t orca-cloud-sharing:local -f cloud/apps/sharing/Dockerfile .
```

根目录 `.dockerignore` 排除本机依赖、构建输出和本地环境文件；构建只安装 Sharing 及其 cloud 工作区依赖。

`deploy/k8s-ack-prod/` 提供 `kt-orca-prod` 命名空间下的应用、探针、HPA/VPA/PDB、NetworkPolicy、ServiceMonitor 和 Gateway API 基线。容器使用非 root 用户和只读根文件系统，归档校验只写 256 MiB 的 `/tmp` 临时 `emptyDir`，退出时清理由应用负责，不创建 PVC。镜像版本、RDS、文件服务凭据和入口 Tunnel 必须分别经 CI、KTSecret 和边缘 GitOps 配置完成，不能直接应用未评审配置。

首次真实灰度前必须完成：

1. `ORCA_USER` 角色 migration 与目标账号的显式授权。
2. 一个 Artifact、一个 Skill/Bundle、一个 Bot 的端到端发布、下载和撤销。
3. Identity 吊销、跨账号拒绝、跨 workspace 拒绝、文件服务故障和数据库故障注入。
4. 公网 `/metrics` 匿名 401、内部采集成功、真实 trace、不可变镜像版本确认。

回滚只切回旧版本，保留历史元数据与审计；禁止用删除历史分享、聊天或账号的方式回滚。

API 契约：[`docs/api/openapi.yaml`](docs/api/openapi.yaml)。
