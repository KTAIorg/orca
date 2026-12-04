# Orca 上游同步与 KT 定制边界

## 血缘与远端

- 上游：`https://github.com/stablyai/orca.git`，只读，remote 名为 `upstream`。
- KT fork：`KTAIorg/orca`（待 GitHub 授权创建后接入），remote 名为 `origin`。
- 保留完整上游 Git 历史，不使用 ZIP 或 squash 快照。
- 基线版本：`v1.4.288`；不因为追求新版本而把不兼容的上游改动混入身份与分享改造。

## 同步策略

- 安全修复立即评估并同步；常规每个上游 release 评估一次，至少每季度一次。
- 在 `upstream-sync` 分支合并上游 release tag，先验证，再经 PR 合入主线。
- 冲突优先级：安全修复 > 上游已有实现 > 本文件允许的 KT 定制 > 纯风格上游。
- 不在 `upstream-sync` 分支直接生产部署；生产从已评审的主线与 GitOps 晋升而来。

## KT 定制白名单

- `src/main/orca-profiles/kt-identity/**`：KT 设备会话适配。
- 账户配置、会话后端标识、KT 登录文案及相应测试。
- `cloud/apps/sharing/**`：KT 分享控制面、契约、测试与部署基线。
- `src/main/artifacts/`、`src/main/skills/cloud/`、`src/main/bots/sharing/` 中必要的 KT 上下文与域名适配。
- 本文、KT 配置文档、CI/CD 与 GitOps 配置。

`cloud/apps/relay/`、`cloud/apps/push/` 的 Relay/E2EE 与推送核心协议不在本批身份改造范围内。不得借 KT 定制绕过上游的会话加密、设备授权或包校验。

## 同步验证

```bash
pnpm check:changed --base=v1.4.288
cd cloud && pnpm --filter @orca-cloud/sharing test
cd cloud && pnpm --filter @orca-cloud/sharing typecheck
cd cloud && pnpm --filter @orca-cloud/sharing build
```

还需在隔离 profile 中验证 KT 登录、设备吊销、Artifact/Skill/Bot 分享和撤销；没有真实灰度证据时不得扩大到生产全量。
