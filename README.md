# 安心陪伴 / 心安处（SafeHome / ReadFeedback）

更新时间：2026-12-13

SafeHome 是一个面向家长与学生的**非诊断心理支持与研究协作系统**，以情绪调节、支持性反馈、行为练习、松动完美工坊和人工支持为主线，同时包含受控心理测评、研究工作流、隐私/安全治理与仅限合成数据的 AI 研究沙盒。

## 当前事实入口

开始工作前按需读取以下权威文档：

1. `AGENTS.md` — Agent 工程工作规则、安全红线与门禁命令速查
2. `ARCHITECTURE.md` — 模块化单体架构、双通道隔离、身份、未成年人与 AI 边界
3. `DESIGN.md` — 双端青瓷米纸视觉规范、防 AI 味清单与动效标准
4. `CONTEXT.md` — 审批、知情同意与责任角色术语
5. `docs/00_当前事实基准/当前进度交接.md` — 当前进度与继续入口（仅按需读最新一节）

历史归档材料位于 `docs/09_历史归档/`，仅用于追溯，不覆盖当前源码事实。

## 产品定位与核心闭环

```text
记录 → 识别 → 支持性反馈 → 练习/工坊 → 复盘 → 人工支持
```

SafeHome 聚焦情绪事件记录、非评判支持性反馈、86 张循证训练卡、10 套松动完美工坊（L1–L3）、33 份受控心理测评与人工督导支持；严禁被解释为心理/精神疾病诊断系统、自杀概率预测器、自动危机处置器、固定人格分类器或自由聊天式治疗 AI。

## 目录结构（2026-12）

```text
apps/miniprogram  微信小程序参与者端（3 Tab · 16 主包页 · 5 分包 · 共 54 页）
apps/web          Web 双通道前端（public_2c 家长陪伴工作台 + internal_admin 科研管理后台）
backend           Flask 模块化单体 API + 领域服务（MySQL 8.4 head 2026_12_01_087 + Redis / SQLite）
content           版本化心理内容（86 卡 / 33 量表 / 9 短课 / 说法库）、策略与治理注册表
shared            前后端共享 API 机器契约、常量与类型
scripts           本地一键检查、架构/安全/视觉/CI 验证工具
docs              活跃事实基准、技术真相与历史归档
```

详细运行时领域、身份鉴权、未成年人保护、风险分流与 AI 沙盒边界见 `ARCHITECTURE.md`。

## 验证与必需 CI

必需 CI 由 `.github/workflows/check.yml`（含 `backend`、`mysql-redis`、`web`、`npm-audit`、`miniprogram`、`content-api`、`artifact`、`security-contract`、`risk-triage-gate` 与聚合 `release-gate`）和 `.github/workflows/targeted-hardening.yml` 执行。

常用本地一键与分域验证命令：

```powershell
pwsh -File scripts/check_all.ps1 -Scope all
python -B backend/scripts/validate_content.py
python -B backend/scripts/check_miniprogram_release_gate.py
python -B backend/scripts/check-anti-slop-gate.py --scope all
python -B backend/scripts/audit_runtime_architecture.py
python -B scripts/audit_non_ui_client_engineering.py
python -B backend/scripts/scan_task31_security.py
node scripts/audit_web_domain_boundaries.mjs
```

## 发布边界说明

“源码完成”“自动测试通过”“engineering complete”均不等于正式上线批准。正式试点或上线仍需真实 CloudBase / MySQL 8.4 / Redis 环境、微信真机、心理学人工审核、伦理/隐私/安全审核与责任负责人具名批准等独立证据。
