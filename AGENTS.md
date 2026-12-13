# AGENTS.md

更新时间：2026-12-13

本文档是「心安处（SafeHome / ReadFeedback）」的长期 Agent 工作规则，所有开发、重构、文档与自动化任务均须遵守。

## 1. 定位与当前架构事实（2026-12）

本项目是基于 UP 跨诊断情绪调节框架的**非诊断**家庭心理支持与研究协作系统（模块化单体，非诊疗、非人格定性、非自动危机处置），主闭环为「记录 → 识别 → 支持性反馈 → 练习 → 复盘 → 人工支持」。

- **核心目录分工**：
  - `backend`：Flask 模块化单体路由与领域服务；MySQL 8.4（迁移 head `2026_12_01_087`）+ Redis（本地开发/测试兼容 SQLite）。
  - `apps/miniprogram`：微信小程序端；3 个 Tab、16 个主包页、5 个分包（`tools`、`staff`、`ta`、`pilot`、`workshops`，共 54 页；`subpackages/workshops` 承载 10 套松动完美工坊 L1–L3），主包严格 `< 1,450,000 B`。
  - `apps/web`：React/Vite 双通道前端；严格隔离 `public_2c`（家长公开与陪伴 2C 入口）与 `internal_admin`（科研/督导/管理后台），双端 2C 共享测评、训练卡、内容库与安全保护逻辑。
  - `content` / `shared` / `scripts` / `docs`：版本化内容与治理规则、前后端共享 API 契约、构建审计脚本、项目文档。

## 2. 不可妥协的五类安全与伦理红线

以下五类运行时与合规红线由代码和门禁强制执行，绝不精简或降级：

1. **参与者安全分流**：高危信号禁止推荐普通训练卡，统一进入人工复核/现实支持；公共急救热线 `12356 / 120 / 110 / 12338` 统一写作「紧急求助」，严禁标注“免费”。
2. **隐私与有效知情同意**：知情同意须明确、分用途、可撤回；研究导出默认匿名化与脱敏；`internal-rd` AI 沙盒严禁接入真实参与者数据。
3. **未成年人保护**：学生普通心理数据须先完成年龄段确认；未满 14 周岁须同时具备有效家庭绑定、监护人同意与本人 assent；安全求助、风险分流与绑定/同意路径不得被阻断。
4. **身份与对象权限**：生产环境严禁使用 `X-Admin-Token`（仅作开发/测试兼容）与默认密钥；审计 `actor_id` 必须取自认证上下文，严禁由请求 body 指定；Web 端 Bearer Token 仅存 `sessionStorage`，禁止写入 `localStorage`。
5. **生产发布与非诊断边界**：自动测试通过或 `engineering complete` 不等于人工签字与生产上线批准；严禁诊断化或人格标签表达（如焦虑症/抑郁症/控制型人格/病态互动，免责否定句除外）；沙盘等表达媒介仅作访谈线索，禁止自动解释潜意识。

## 3. 工程纪律与防膨胀

- **总量控制（核心原则）**：默认不新增冗余门禁、注册表、证据包或冻结流程；确需新增时须保护第 2 节五类风险之一、由代码或普通测试强制执行，并说明替代项与退出条件。
- **日常不绑定源码哈希**：不新增写死源码哈希、行号或 commit SHA 的日常测试；冻结与外部签字材料仅在正式 RC 阶段由脚本一次生成，结论落定即解冻归档。
- **单点记录与内容优先**：同一事实只写一处；新增或调整训练卡、反馈规则、知情同意与隐私文本优先修改 `content/`（`content/training_cards.json`、`content/feedback_rules.json`、`content/consent.md`、`content/privacy.md`），不先改代码。
- **分层回归**：开发中只跑首个失败契约与直接受影响测试；改完后跑一次受影响组合回归；仅当公共认证/授权、DB 迁移、API/shared 契约、核心配置、内容规则或生产构建变动时扩大跨模块回归；纯文档改动只跑文档一致性与 `git diff --check`；阶段收口、required CI 与正式 RC 跑全量回归。
- **运行卫生**：所有 Python/pytest 命令加 `-B` 并设 `PYTHONDONTWRITEBYTECODE=1`，临时目录与 pytest `--basetemp` 不落 C 盘；修改/新建文本文件保持纯 LF；新增非 pytest 增量文件禁止使用下划线 `_`。

## 4. 确定性门禁命令速查表

| 门禁职责 | 确定性命令 |
| --- | --- |
| 一键本地全量/分域回归 | `pwsh -File scripts/check_all.ps1 -Scope all` |
| 内容 Schema、边界与禁用词 | `python -B backend/scripts/validate_content.py` |
| API 机器契约与向后兼容性 | `python -B backend/scripts/build_api_contract.py --check` / `python -B backend/scripts/check_api_compatibility.py` |
| 小程序包体/LF/禁嵌套/10工坊 | `python -B backend/scripts/check_miniprogram_release_gate.py` |
| 双端与内容反 AI 味守卫 | `python -B backend/scripts/check-anti-slop-gate.py --scope all` |
| 共享设计令牌一致性 | `python -B scripts/check_design_tokens.py` |
| 后端模块化单体架构边界 | `python -B backend/scripts/audit_runtime_architecture.py` |
| Web/小程序非 UI 传输与鉴权 | `python -B scripts/audit_non_ui_client_engineering.py` |
| Web 分域 API 边界守卫 | `node scripts/audit_web_domain_boundaries.mjs` |
| 本地安全配置与根文档卫生 | `python -B backend/scripts/scan_task31_security.py` |

## 5. 文档单点更新与 Git 收口规则

- **显式暂存**：提交前先核对 `git status` 与 `git diff --name-only`，必须使用 `git add -- <paths>` 显式指定路径；严禁提交 `*.sqlite3`、`*.db`、`__pycache__/`、`.venv/`、`node_modules/`、`dist/` 等运行产物。
- **活跃单点文档**：
  - `docs/00_当前事实基准/开发日志.md`：每个改动任务追加一条（不超过 10 行，不粘贴长日志或哈希清单）。
  - `docs/00_当前事实基准/当前进度交接.md`：仅在运行状态、阻塞项或继续入口变化时更新。
  - `docs/00_当前事实基准/项目进度统一口径.md`：仅在阶段结论变化时更新。
- 严禁在任何文档或提交记录中写入真实密钥、令牌、Cookie、数据库连接串、生产云环境 ID 或未脱敏用户隐私。

## 6. 按需深读指针

- UI 视觉、文案、防 AI 味与动效规范：`DESIGN.md`
- 模块化单体领域边界、鉴权、MySQL/Redis 与 AI 沙盒：`ARCHITECTURE.md`
- 合规、审批与责任角色术语：`CONTEXT.md`
- 项目总览与常用验证入口：`README.md`
- 活跃进度交接（仅按需读最新一节）：`docs/00_当前事实基准/当前进度交接.md`
- 历史归档与旧日志（`docs/09_历史归档/`）：默认不通读，仅在溯源时按关键词检索。
