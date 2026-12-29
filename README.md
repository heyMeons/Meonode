<div align="center">
  <img src="./antigravity-plugin/assets/logo.svg" alt="Meon Studio" width="64" height="64" />
  <h1>Meon Studio</h1>
  <p><strong>Local-First Agent-CMS Control Plane</strong></p>
  <p>个人异构内容资产与公网静态站之间的本地化编译、质量门禁、规则自进化与受控发布中枢。<br />仅绑定本机回环 <code>127.0.0.1:4390</code>，零云端 CMS 依赖，让原始素材、Agent 编排、审阅校样与发版闸门彻底物理隔离。</p>
  <p><code>Bun</code> · <code>SQLite WAL</code> · <code>React 19</code> · <code>TypeScript Strict</code> · <code>56 REST/SSE Endpoints</code> · <code>Loopback Only</code></p>
  <p>
    <a href="https://github.com/heyMeons/meon-studio/releases">下载 Meon Studio ↗</a> ·
    <a href="https://github.com/heyMeons/meon-portfolio-case">独立转译 Skill (<code>meon-portfolio-case</code>) ↗</a> ·
    <a href="#二全局内核与架构拓扑">架构拓扑</a> ·
    <a href="#三六大单线发布流与真实工作场景">单线发布流</a> ·
    <a href="#五四重安全边界与确定性硬参数">安全与硬参数</a> ·
    <a href="#六本地快速启动环境配置与目录结构">本地启动</a> ·
    <a href="./site/index.html">独立交互展示站</a>
  </p>
</div>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/workbench-dark.png" />
  <img src="./docs/assets/workbench-light.png" alt="Meon Studio 本地化单线内容控制室（100% 脱敏演示数据）" width="100%" />
</picture>

> **生产实操落地**：Meon Studio 已在作者个人网站 **[`meon.uno`](https://meon.uno)** 日常实操运行并完整落地，持续管理全站作品专著、独立 `/lab/` 产品矩阵与 `llms*.txt` 的编排、质检与受控发版。
> **双仓库解耦架构**：本仓库（[`heyMeons/meon-studio`](https://github.com/heyMeons/meon-studio)）是负责调度、沙盒、审阅、规则进化与受控发版的**本地 CMS 控制面板**；核心内容转译引擎（含 `preflight-qa.py` 自动化预检）已独立开源为 **[`heyMeons/meon-portfolio-case`](https://github.com/heyMeons/meon-portfolio-case)**，支持接入本工作台，也可单独 `git clone` 独立使用。
> **独立交互展示站**：仓库内置零构建、离线即开即用的纯静态展示页 [`./site/index.html`](./site/index.html)，可直接体验工作台模拟舱、Skill 进化沙盒与 `88%` 物理滑块闸门。

---

## 一、为什么做 Meon Studio

用本地 Git + MDX + 静态站（如 Astro）+ AI Coding CLI 维护作品集、技术专著、开源工具与实验项目时，内容生产长期卡在三类方案的结构性死结里：

| 现有方案 | 结构性短板 | 真实工作中的故障后果 |
| :--- | :--- | :--- |
| **传统云端 Headless CMS** | 强绑定 SaaS 数据库与富文本模型；要求把原图、文档与设计源文件上传至第三方云端 | 私有归档与受限素材存在外泄风险；无法直接调度本机 Agent CLI 处理多格式本地文件；云端编辑与静态站构建配额彻底脱节 |
| **纯手写 Git + MDX 静态站** | 异构素材（设计稿、PDF、代码仓、笔记）全靠手工转译与切图；跨篇关联、独立配置页、`llms.txt` 靠人工维护 | 排版与暗色适配无法同屏校样；跨篇互链随重构腐烂为死链；一次误操作 `git push main` 直接把半成品推上公网 |
| **无护栏的 AI Agent 直接改仓库** | Agent 读写权限横跨源目录、生产仓与全局 Prompt；输出缺少确定性 Schema 与构建预检 | 原始素材有被覆写风险；草稿与重资产直接污染公网仓库；每次临时修补都追加进 Prompt，导致 Skill 规范持续膨胀、前后冲突 |

**Meon Studio 的核心解法**，是在「原始素材存储」与「公网静态站仓库」之间插入一根物理独立、仅监听 `127.0.0.1:4390` 的**本地控制面（Control Plane）**：

- **输入侧只读隔离**：本地归档与只读存储永远不被可写进程触碰，由工作台单向拷贝进单任务沙盒（上限 `250 MB`）后才交给 Agent 编排。
- **执行侧确定性门禁**：Agent 交付必须先在隔离 `workspace/` 跑完四层确定性 QA（Schema 契约、本地资产、硬编码密钥、预览页预检）才能原子落盘，且严禁在生产任务中直接改写全局 Skill。
- **发布侧互斥两段闸门**：草稿、SQLite 流程库与备份快照永不进入公网仓库；公网发版必须先在隔离分支完成全量构建与产物配额校验（Stage 1），再经 `88%` 物理滑动确认与竞态复检合入 `main`（Stage 2）。

---

## 二、全局内核与架构拓扑

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
  <img src="./docs/assets/architecture-light.svg" alt="Meon Studio 全局内核与受控发布拓扑图" width="100%" />
</picture>

### 1. 双仓库解耦与物理契约隔离

Meon Studio 在架构上执行**双层解耦**——上游将「编排控制面」与「内容转译规则」拆分为两个独立开源仓库，下游将「本地控制面」与「公网静态站」完全分仓隔离：

| 独立仓库 | 定位与职责边界 | 获取与复用方式 |
| :--- | :--- | :--- |
| **[`meon-studio`](https://github.com/heyMeons/meon-studio)**（本仓库 · [Releases ↗](https://github.com/heyMeons/meon-studio/releases)） | **Agent 时代本地 CMS 控制与发布操作面板**：承担只读沙盒调度、`agy` CLI 流式编排、SSOT/SQLite 控制面、同屏校样与双向图谱、Skill 防膨胀进化治理、Lab/`llms*.txt` 同步与两段式安全发版 | 克隆部署于本地回环 `127.0.0.1:4390`，或通过 Antigravity MCP 插件按需唤醒 |
| **[`meon-portfolio-case`](https://github.com/heyMeons/meon-portfolio-case)**（独立开源 Skill） | **核心内容转译与预检引擎**：将设计稿（Figma / Sketch）、提案文档（PDF / Keynote / PPTX）或自研代码仓库编译为风格解耦的 MDX 专著与微缩交互沙盒，自带 `preflight-qa.py` 自动化预检脚本 | 既可接入 Meon Studio 驱动生产与质检，也可单独 `git clone` 至 `~/.gemini/config/skills/` 独立使用，或在 `config/skills-registry.json` 中自由替换为其他自定义 Skill |

与此同时，Meon Studio（`$STUDIO_ROOT`）与目标公网静态站（`<YOUR_SITE_REPO>`）完全分仓运行，不存在共享数据库或运行时耦合，仅通过三项确定性契约交互：

1. **内容契约**：共享 JSON Schema（`schema/content.schema.json`）约束四轨 MDX Frontmatter 与扩展字段，编译期与运行时同源校验。
2. **同步桥脚本**：Stage 1 发布时驱动目标站内的 `site/scripts/sync-studio.mjs`，按累计集合精确同步受控静态目录、清单、`lab-slides.json` 与 `llms*.txt`。
3. **隔离 Git 分支**：所有写入目标站的操作均受进程级互斥锁（`withPublishLock`）保护，切出独立 `content/sync-*` 分支验证，失败全量回滚并删分支，目标站 `main` 分支在人工滑块过闸前始终保持洁净。

### 2. 数据面（SSOT）与控制面（SQLite WAL）分离

为了同时保证「内容资产长期明文可读可迁移」与「复杂流程态可追踪可自愈」，持久化层严格拆分为数据面与控制面：

| 层次 | 物理介质 | 核心职责 | 写入与防错机制 | 是否入公网仓库 |
| :--- | :--- | :--- | :--- | :--- |
| **数据面（SSOT）** | `data/content/<collection>/<slug>/` | 承载 `works` / `vibe` / `opensource` / `articles` 四轨权威明文内容与局部资产 | 临时文件 + `fs.renameSync` 原子写盘（`writeFileAtomic`）；软删除移入 `data/trash/` 并重置关联队列 | 仅 `published` 成品经 Stage 1 同步桥导出 |
| **控制面（流程态）** | `data/studio.db`（Bun 内置 `bun:sqlite`，零 ORM） | 记录 10 态生命周期、分类树、Agent 会话/事件、QA 报告、进化提案、发布批次、Lab 覆盖与本地巡检目标 | `WAL` + `busy_timeout = 15000` + `foreign_keys = ON`（**9 张表 + 5 索引**）；启动自动自愈孤儿任务与卡死态 | **永不入库** |

**四轨目录结构示例（兼容 Astro Content Collections）**：

```text
data/content/
├── works/atlas-grid-engine/           # 深度案例：index.mdx + index.html + cover.jpg + assets/*
├── vibe/kinetic-proof-grid/           # 交互实验：index.mdx + 独立沙盒入口 HTML + assets/*
├── opensource/mono-keymap/            # 开源工具：index.mdx + 仓库/许可证元数据 + 预览页
└── articles/local-control-plane/        # 工程笔记：index.mdx + 明暗双主题预览页
```

**10 态底层内容生命周期与重启自愈**：

```text
draft / generating ──▶ [qa_failed | needs_decision]
                   ──▶ in_review ◀──▶ revising
                   ──▶ approved ──▶ synced (Stage 1 隔离分支) ──▶ published (Stage 2 合入 main)
                           └──▶ archived (侧向留存，随时可移回待审)
```

服务每次启动自动执行 `recoverOrphanedJobs()`、`recoverOrphanedPromotingProposals()` 与 `intake_queue` 孤儿复位：进程异常退出后，卡在 `queued`/`running` 的任务标为 `failed`，卡在 `generating`/`revising` 的条目自动恢复为 `in_review`，杜绝状态死锁。

---

## 三、六大单线发布流与真实工作场景

工作台前端采用 `100dvh` 锁定双栏壳体（`224px` 左侧单线导航 + 右侧独立内滚工作区），按内容生命周期自上而下串成 6 个工位；`待部署`、`已上线`、`Lab 页面` 共用统一底部悬浮操作台（`56px` 同心圆角 `floating-dock`），跨视图审阅具备连续定位记忆与全链路脏草稿守卫（切换视图/条目或 `beforeunload` 统一拦截）。

### 单线六模块上下游契约矩阵

| 生命周期工位 | 上游输入 | 产出物 | 触发的下游状态与防错机制 |
| :--- | :--- | :--- | :--- |
| **1. 新建 / 导入 (`intake`)** | 本地只读路径、拖拽上传、`intake_queue` 候选、一句话需求 | 单任务沙盒产物 + 结构化 JSON + SSE 事件流 + 候选 `evolutionProposals[]` | 跑完四层 QA 门禁后落盘入 `in_review`（未过标 `qa_failed`）；队列与文章库双向去重防重复建稿 |
| **2. 文章库 (`library`)** | `in_review` / `qa_failed` / `approved` / `archived` 条目 | 修订后的 `index.mdx` / `index.html` / `vibe` 代码、分类树归属、`relations[]` 正向边 | 拖拽卡片归入左侧分类节点（悬停 `280ms` 自动展开，删分类仅退回未分类不删文）；保存即重跑 QA；通过后进入 `approved` |
| **3. Lab 页面 (`lab`)** | `studio` / `products` / `about` 分组配置、图标、明暗 5 色点阵参数 | 事务落库 `lab_slides` + 原子写出 `data/exports/lab-slides.json` + 本地覆盖图标 | 字节级漂移检测点亮侧栏琥珀点 `labChanged`；支持一键独立打包送入待部署或按官网基线还原 |
| **4. 待部署 (`deploy`)** | `approved` / `synced` 稿件 + 线上 5 维漂移（排序 / 下架 / Lab / `llms*.txt`） | 隔离分支 `content/sync-*` + 构建校验 + `CHANGES.md` 草稿 + `origin/main` 推送 | 默认 0 勾选、缺预览页禁选；Stage 1 预检通过亮绿点 `hasReadyBatch`；Stage 2 拖过 `88%` 滑块才合入 `main` 并置 `published` |
| **5. 已上线 (`live`)** | 目标站 `studio-manifest.json`、`site/dist`、Git `HEAD`、公网/调试站响应 | 排序调整、精选切换、撤回下架队列、实时 `llms*.txt` 导出、四维巡检归因 | 任一维漂移亮琥珀点 `liveDrift`；排序、下架与漂移均收敛回待部署闸门统一发版，杜绝绕过构建直改线上 |
| **6. Skill 进化 (`evolution`)** | 各生产任务产出的 `evolutionProposals[]` + 手工登记建议 | 聚类决策卡 + 全量冷备快照 + `diff -ruN` 审计记录 + 更新后的 Skill 文件 | 置于底栏不打断主发布流；按 `skillId` 串行排队防并发覆写；支持级联回滚并反哺下一轮编排 |

---

### 场景 1：异构素材投喂、单任务沙盒编排与原位续接修订

- **痛点**：原始素材分散在设计稿、PDF、代码仓与本地归档，手工编排耗时；异步生成像黑盒；单篇微调时反复重贴上下文。
- **交互闭环**：
  - `IntakeView` 拆为 `上传素材`、`待转换`、`转换记录` 三标签：切换归属轨道自动绑定 `config/skills-registry.json` 中对应的 Skill，模型与模板选项折叠降噪；预扫队列标出「需脱敏」项并与已入库条目双向去重。
  - 右侧 `JobStreamPanel` 将底层事件流转译为明确阶段提示（整理素材 → 分析素材 → 读取并生成页面 → 撰写结构 → 执行质检），配秒表、停止按钮与可折叠工具调用日志。
  - 审阅台微调单篇（如 `works/atlas-grid-engine`）时，底栏「修订」浮层若检测到 `lastConversationId` 默认勾选**「续接上下文」**（`⌘+Enter` 提交），修订完成后自动递增 `previewReloadSeq` 热刷预览。
- **底层机制（`server/agy-runner.ts`）**：
  - `POST /api/jobs` 立即返回，`copySourceReadonly()` 在异步任务内单向拷贝至 `data/jobs/<jobId>/input/`：跳过嵌套软链、过滤 `.git`/`node_modules`/点文件，强制 **`250 MB`** 上限（覆盖 multipart 上传）。
  - 以 `--no-server --dangerously-skip-permissions --sandbox --output-format stream-json --json-schema schema/agy-result.schema.json --add-dir <inputDir> --print-timeout 15m` 调度本机 `agy` CLI（复用本机可用模型，支持配置指定）；续接修订附加 `--conversation <id>`，覆盖 SSOT 前自动将旧版冷备至 `prev-backup`，失败或取消精准回滚原状态。
  - `stream-json` 逐行持久化写入 `job_events`，SSE 接口支持标准 `Last-Event-ID` 增量重放与 `15s` 心跳保活；前端先拉终态快照再判流，终态历史任务只读不建重复连接。

### 场景 2：同屏校样审阅、双向知识图谱与四层确定性 QA

- **痛点**：纯源码编辑器看不到真实页面排版、移动端折行与明暗适配；跨篇互链易成死链；快速切稿易引发异步竞态闪屏。
- **交互闭环**：
  - `InspectorPane` 在单屏聚合 `预览` / `信息` / `正文` / `代码`（仅 `vibe` 轨可见）/ `素材与质检` 5 模式，未保存标签亮琥珀点。
  - 预览区支持**桌面 / `390px` 移动端**视口切换与**画布独立浅/深主题切换**（经 URL `?theme=` 与 `postMessage({ type: 'meon-studio-theme' })` 透传，不干扰工作台自身外观）。
  - `信息` 标签除编辑 Frontmatter 与仅留本地的审阅备注外，同屏展示**「引用了（`relations`）」**与**「被引用（`backlinks`）」**芯片，点击即可在 `works/atlas-grid-engine`、`vibe/kinetic-proof-grid`、`opensource/mono-keymap` 之间跨轨道直跳。
- **底层机制（`server/qa.ts`、`server/schema.ts`、`server/db.ts`）**：
  - **四层确定性 QA（`runItemQa`）**：① `parseMdx` + Zod `FrontmatterSchema` 契约校验（kebab-case Slug、`taxonomy ≤ 32` 字符及各轨扩展块）；② 核验 `./assets/*` 实存，对 `vibe` 轨道检查入口 HTML 并静态拦截硬编码密钥（`AIza` / `sk-` / `ghp_`）；③ 对含 `index.html` 的 `works` 条目派发 `preflight-qa.py`（硬超时 `30s`），检查 6 类规则（资产完整性、跨篇 `../` 链接可达性、元信息泄露、Tailwind Play CDN 陷阱、统一 CMS 外壳与 7 级 `--cms-fs-*` 字阶、正文泄露）；④ 区分阻断项（`schemaErrors` / `scriptIssues`）与提示项（`warnings`）落库。
  - **零双写漂移的双向图谱**：`relations[]` 定义 5 类语义边（`references | applied_in | related | series | planned_extension`），正向边随 Frontmatter 落盘 SSOT 并同步 `items.relations_json`；反向边在详情接口由 `computeBacklinks()` 运行时全库聚合计算。
  - **前端竞态与沙盒**：快速切稿通过 `reqSeqRef` + `AbortController` 取消过期请求，`300ms` 延迟 loading 防闪屏；`vibe` 预览强制降权为 `sandbox="allow-scripts"` 隔离同源脚本。

### 场景 3：Lab 独立矩阵配置与字节级漂移同步

- **痛点**：独立产品矩阵页 `/lab/` 混合主视觉、产品项、理念列表、自定义图标与双套 5 色点阵参数，手改 JSON 极易写坏色值、缓存不刷新或误删全部可见项导致白屏。
- **交互闭环**：
  - `LabManagerView` 采用 `284px` 分组目录（`studio` / `products` / `about`）+ 三段平铺表单（`基础内容` / `视觉与点阵` / `专属附加信息`），支持 4 种内置点阵徽标、点阵字母词/种子（如 `Canvas Probe`、`Proof Grid`、`Keymap Lab`）、6 套双色精选色板与 Light/Dark 各 5 色通道（`bg / ink / mid / accent / dim`）微调。
  - 支持行内切换「官网展示 ↔ 临时隐藏」、同组排序、`⌘S` 保存与顶栏直开 `/lab/` 正式站预览；产生配置漂移时底部 Dock 自动浮现，可一键按官网还原或直接打包送入发布闸门。
- **底层机制（`server/lab.ts`）**：
  - 首次启动自动从目标站 `lab-slides.json` 灌入 SQLite `lab_slides`；写操作强制守卫**至少保留 1 条可见条目**且锁定唯一 `studio` 主视觉项禁删禁移组；图标上传限定 **`≤ 5 MB`** 与 5 种图像后缀白名单（`.webp/.png/.jpg/.jpeg/.svg`），原子写入 `data/lab-icons/<id>-icon.<ext>` 并清理旧后缀与孤儿文件，前端附 `?v=iconRev` 破缓存。
  - **双层精准漂移检测（`hasLabDrift`）**：固定键序规范化 JSON 比对 + `Buffer.compare` 图标**字节级比对**。预览路由 `/media/lab/*` 按「本地覆盖 `no-store` → `site/dist` → `site/public`」三级回退，修改即见效。

### 场景 4：Skill 防膨胀自我进化闭环

```text
生产任务沙盒试炼 ──▶ evolutionProposals[] 入库 ──▶ 7类语义聚类 + SHA-1 兜底 (must / optional / skip)
                                                               │ (人工审批 / 一键清理噪音)
    反哺下一轮编排 ◀── diff -ruN 留证 & 级联回滚 ◀── agy 防膨胀合并 (8m / 5阶段SSE) ◀── 按 skillId 串行冷备
```

- **痛点**：Agent 规范一成不变会反复踩同样的格式/脱敏坑；若允许任务直接改写全局 Skill，规则会在几轮后失控膨胀且不可追溯。
- **交互闭环**：
  - `EvolutionView` 将零散提案聚合成决策卡并分三档：`建议采纳 (must)`、`可选 (optional)`、`建议忽略 (skip)`，双栏对比「不改会怎样 vs 改完会怎样」，支持一键清理噪音项；历史视图顶部直接列出各 Skill 的**文件数与总行数**监控体量（手动登记默认指向 `references/` 子层而非主 `SKILL.md`）。
  - 点击「采纳」实时亮显 5 阶段进度（`排队中 → 备份快照 → 合并规则 → 核对变更 → 已生效`），生效后就地展开真实 `unified diff` 并提供回滚入口。
- **底层机制（`server/evolution.ts`）**：
  - **语义聚类降噪（`buildEvolutionDigest`）**：内置 7 条高频语义聚类规则（源格式拆包、代码产品输入、污染与隐私拦截、老文档提炼、概念/POC 范式、混合沙盒骨架及工作台工具项防膨胀过滤）+ SHA-1（按 `skill_id::target_file`）动态兜底分组。
  - **按 `skillId` 串行互斥晋升与回滚**：批准接口返回 `202 Accepted`，按 `skillId` 排入内存串行队列（`skillQueues`）彻底消除并发覆写；先将目标目录完整冷备至 `data/backups/skills/`，再调用 `agy`（硬超时 `8m`）遵循进化协议执行去重精炼合并，经 `/api/evolution/tasks/stream` 推送去重轨迹。
  - **异常自保与级联回滚**：`agy` 非零退出或异常时自动删除半成品并从冷备完整还原，提案退回 `pending`；成功则运行 `diff -ruN` 留证入库。回滚同样排入 `skillId` 串行队列，还原目录并将共享快照及该时间点之后同 Skill 上已生效的后继提案级联标为 `rolled_back`。

### 场景 5：两段式发布闸门、物理滑动确认与 `llms*.txt` 自动生成

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/release-gate-dark.png" />
  <img src="./docs/assets/release-gate-light.png" alt="Meon Studio 两段式安全发布闸门与 Slide-to-Confirm 物理滑动确认" width="100%" />
</picture>

- **痛点**：静态站直推 `main` 容错率为零；增量同步脚本容易误删历史上线作品或遗漏 `llms.txt` / Lab / 排序漂移；误点一次按钮即可触发生产发版。
- **两段式过闸闭环（`DeployView` + `SlideToConfirm` + `server/publisher.ts` + `server/llms.ts`）**：
  - **Stage 1（隔离分支打包预检）**：
    - 默认 0 勾选防误全选、缺预览页条目禁用勾选；无新增稿件但检测到 5 维线上漂移（`pendingRemovals` / `dirtyLiveKeys` / `orderChanged` / `llmsChanged` / `labChanged`）时，悬浮 Dock 自动切为「打包线上变更」。
    - 全程运行于进程级 Git 互斥锁 `withPublishLock()`：校验目标站处于干净 `main` 分支 → 逐篇复核状态、预览页与实时 QA → 按「已上线 ∪ 本次选中」**累计集合语义**切出 `content/sync-[suffix-]<ts-hex>` → OS 临时目录隔离生成 `llms*.txt` 并刷新 `lab-slides.json` → 驱动 `sync-studio.mjs` → 强制通过 `bun run check`、`bun run build` 与产物配额硬门禁（**`≤ 2,000` 文件、单文件 `≤ 25 MB`、总包 `≤ 1 GB`**）→ 仅 `git add` 受控产物提交并**立即切回 `main`**，自动生成 `CHANGES.md` 草稿；任一步失败触发 `abortAndRestore()` 全量回滚删分支。
  - **Stage 2（`Slide-to-Confirm ≥ 88%` 合入推送）**：
    - 确认弹窗**不提供普通点击按钮**，须按住红色滑块拖过 **`88%` 行程阈值（`CONFIRM_THRESHOLD = 0.88`）** 才触发正式合入（带 `ResizeObserver` + `setPointerCapture` 防脱手、未达标物理回弹，支持键盘 `End / Enter`）。
    - 后端执行二次防竞态复核（拦截打包后被删/退审条目或已恢复上线的待下架条目）+ 上线红线检查（拦截开发态调试开关 `SHOW_DEV_LLMS_LINK = true` 泄漏）→ `git merge --no-ff`（冲突自动 `merge --abort`）→ `git push origin main` → 自动清理已合入的 `content/*` 分支 → 批量置 `published` 并清巡检缓存。
  - **`llms*.txt` 确定性生成与 PII 守卫**：仅导出 `status = 'published' AND has_preview = 1` 条目（按 `display_order` 优先、`date_label DESC` 次之），产出 `llms.txt` 与 `llms-full.txt`；写盘前强制执行 PII 正则断言（拦截手机号、排除 `@2x/@3x` 后缀的邮箱及自定义敏感标识），任一命中即抛错阻断。

### 场景 6：公网多维巡检与同源本地正式站预览

- **痛点**：发版推送后难以确认每篇内容是否真正在边缘节点可达；域名 DNS 未就绪或临时预览 Token 过期时，难以在完整站点壳内核验成品。
- **交互闭环**：
  - `LiveView` 顶部 4 格总览线上分布、精选数、正式站状态与 `llms.txt` 实时预览；列表支持拖拽与置顶/上下移排序（搜索或精选筛选态锁定排序防错位）、一键精选与撤回下架（待下架区一键恢复）。
  - 每行标注实测存在态徽章（`线上可见 / 线上未命中 / 已入正式站 / 待推远端 / 未入站点` + `有本地改动`）；远端鉴权过期（401）、DNS 未解析或构建过期时，顶部单行引导条直接给出「刷新构建 / 本地正式站预览 / 更新调试链接」闭环按钮。
  - `SitePreviewModal`（`94vw × 90vh`）支持单篇在「官网完整壳 / 文章独立页 / 官网首页」三态秒切与桌面/`390px` 视口切换，产物过期（`distStale`）时可一键原地重建并热刷。
- **底层机制（`server/site-verifier.ts`、`server/index.ts`）**：
  - **四维并行核验（`GET /api/site/verify`）**：并行检测 ① `studio-manifest.json` 收录、`site/dist` 非空实存与 `distStale`（`> 2,000ms` 容差）；② `origin/main..HEAD` 未推送提交数；③ 远端探测（`30s` 缓存，`?force=1` 穿透），支持 `auto | production | esa_debug`（`auto` 先探正式域 `3.5s`，不可达自动回落调试链接 `6s`）；④ 手动跟踪最多 `3` 跳重定向并维护同源 Cookie Jar，结合 `dns.lookup`（`2s`）穿透代理 502/503 误报并拦截 `<title>404` 伪 `200`，站根可达后以并发上限 `4` 探测全部已上线条目与 `/llms.txt`，归因为 5 级出现态（`live_verified` / `live_missing` / `missing_in_site` / `pending_push` / `local_ready_remote_blocked`）。
  - **单飞构建与同源只读挂载**：`POST /api/site/rebuild-preview` 以进程内 `rebuildInFlight` 防重复并发构建；后端将 `site/dist` 同源只读挂载至 `/site-live`、`/lab/`、`/_astro/*`、`/media/*`、`/studio-content/*`、`/llms*.txt`，完全绕开外网 DNS 与 Token 限制。

---

## 四、Antigravity MCP 插件形态（零常驻按需启停）

[`antigravity-plugin/`](./antigravity-plugin/) 将 Meon Studio 封装为标准 Antigravity MCP App 插件，解决本地服务常驻占内存、手动启停割裂与 iframe 外链被拦截三个问题：

- **双入口与 5 个 MCP 工具**：提供全局入口（`global`）与辅助侧栏（`aux_pane`，`hideFloatingComposer: true`），暴露 `open_meon_studio`、`meon_studio_status`、`start_meon_studio`、`stop_meon_studio` 及内嵌专用的 `notify_meon_studio_teardown`。
- **单文件 CSP 宿主壳**：`build-ui.ts` 编译出单文件 `dist/app.html`（CSP 严格限定 `127.0.0.1:4390`），顶栏 `36px` 宿主条实时呈现 5 态（启动中 / 运行中含 PID 与篇数 / 停止中 / 已休眠 0 占用 / 异常）并自动同步宿主明暗主题与 CSS 变量。
- **按需拉起与三层防僵尸**：
  1. 首次打开探测 `/api/health`，未运行时派生 `bun run server/index.ts` 并轮询至多 `7s` 等待就绪。
  2. 视图卸载（`onteardown` / `pagehide`）通知 `/api/runtime/teardown` 进入宽限休眠（默认宽限 `60s` / 插件传入空闲超时 `10m`）；**只要存在活跃 Agent 任务、Skill 合并任务或外部 SSE 连接（`activeJobs / activePromoting / activeSseClients > 0`），自动延后退出绝不中断任务**，且 `GET /api/health?probe=1` 探活不续命。
  3. 停止前先以 `ps` 校验命令行确认确为 Meon Studio Bun 进程，先 `SIGTERM` 后 `SIGKILL`；MCP Server 退出或 `stdin` 关闭时自动级联清理托管子进程。
- **跨 iframe 外链握手桥（`web/src/utils/openExternal.ts` ↔ `antigravity-plugin/app.ts`）**：内嵌工作台点击外链先经 `postMessage` 发起 `180ms` 超时握手，宿主校验 origin 与协议后回 `ack` 并调 `app.openLink` 唤起系统浏览器；宿主桥不可用或被拦截时自动降级复制链接到剪贴板并弹 Toast。

---

## 五、四重安全边界与确定性硬参数

### 四重安全隔离防线

1. **输入侧隔离**：原始素材目录 100% 只读，经 `copySourceReadonly()` 单向拷贝至任务沙盒 `input/`（上限 `250 MB`、跳过嵌套软链与 `.git`/`node_modules`），严禁将源目录暴露给可写 Agent 进程。
2. **执行侧隔离**：`agy` CLI 锁定在独立 `workspace/` 并启用 `--sandbox` 与 `--json-schema` 结构化交付；`vibe` 预览 iframe 降权为 `sandbox="allow-scripts"`；静态 QA 自动拦截硬编码密钥。
3. **进化侧隔离**：生产任务禁改全局 Skill；晋升与回滚均按 `skillId` 串行排队，先完整目录冷备再合并，异常自动恢复，`diff -ruN` 留证。
4. **发布侧隔离**：目标站操作全程由 `withPublishLock()` 互斥保护；Stage 1 在独立分支过完 QA + 构建 + 配额后立即切回 `main`；Stage 2 须过 `88%` 物理滑块、防竞态复核与上线红线检查才 `--no-ff` 合入推送。

### 全源码实证确定性硬参数表

| 维度 | 参数项 | 实证值 / 实现机制 |
| :--- | :--- | :--- |
| **网络与回环** | 监听地址与端口 | 强制 `127.0.0.1:4390`（`STUDIO_PORT` 可覆盖，绝不监听 `0.0.0.0`），`idleTimeout = 255s`；Vite 开发代理 `127.0.0.1:5173` |
| **API 规模** | REST / SSE 接口 | **56 个接口**覆盖 **10 大功能域**（Runtime/Meta 4、Categories 5、Intake Queue 3、Items 11、Jobs/SSE 5、Skills/Evolution 10、LLMs 2、Publish 5、Site Verify 3、Lab 8），未知 `/api/*` 强制 JSON `404` |
| **CSRF 防护** | 写请求来源校验 | 所有写方法强制校验 `Host` / `Origin` / `Referer` 属于回环白名单，拦截 `Origin: null` 与跨站调用（`403`） |
| **路径防穿越** | 双重路径收敛 | 文件服务、预览、同源挂载、上传与回滚均经 `assertInside()` + `fs.realpathSync()` 校验，拦截空字节、反斜杠、点文件与 `/preview/*` 下的 `.mdx` 读取（`403`） |
| **存储与事务** | SQLite 并发配置 | `WAL` 模式 + `busy_timeout = 15000ms` + `foreign_keys = ON`；9 张表 + 5 索引；SSOT 统一临时文件 + `rename` 原子落盘 |
| **沙盒与上传** | 体积与格式上限 | 单任务输入沙盒 **`≤ 250 MB`**；Lab 自定义图标 **`≤ 5 MB`**（`.webp / .png / .jpg / .jpeg / .svg` 5 种后缀白名单） |
| **子进程与流** | 超时与心跳保活 | `agy` 编排 **`15m`**、Skill 合并 **`8m`**、`preflight-qa.py` **`30s`**；SSE 心跳 **`15s`**；`/api/health` 对 `agy --version` 缓存 **`5m`** |
| **构建与配额** | 静态站产物门禁 | Stage 1 强制校验 `site/dist`：**总文件数 `≤ 2,000`**、**单文件 `≤ 25 MB`**、**总包 `≤ 1 GB`** |
| **发布确认** | 物理滑动阈值 | `SlideToConfirm` 确认阈值 **`88%`**（`CONFIRM_THRESHOLD = 0.88`），`ResizeObserver` + `setPointerCapture` 防脱手 |
| **远端巡检** | 探测与并发控制 | `30s` 内存缓存；单请求 `6s`（`auto` 首探 `3.5s`）；`dns.lookup` 复核 `2s`；最多 `3` 跳重定向；并发上限 `4`；`distStale` 容差 `2,000ms` |
| **插件休眠** | 按需启停生命周期 | 启动轮询 `7s`；卸载宽限默认 `60s`；空闲休眠独立启动默认 `0`（不自动退出），插件托管传入 `10m`；跨 iframe 外链握手超时 `180ms` |

---

## 六、本地快速启动、环境配置与目录结构

### 1. 环境依赖

- **运行时**：[Bun](https://bun.sh/)（内置 `bun:sqlite`、`Bun.serve`、`Bun.spawn`、`Bun.file`，零 Web 框架与 ORM）
- **核心依赖**：`react ^19.1.0`、`react-dom ^19.1.0`、`zod ^3.25.0`、`js-yaml ^4.1.0`、`lucide-react ^0.511.0`、`typescript ^5.8.3`、`vite ^6.3.5`
- **本地工具**：`git`、本机已登录且可用的 `agy` CLI（编排与 Skill 合并复用本机可用模型，支持配置指定）；预览页深度预检与外壳规范化脚本需 `python3`

### 2. 双仓库获取与本地启动

```bash
# 1. 获取 Meon Studio 控制面板本体（亦可前往 GitHub Releases 下载发行包）
git clone https://github.com/heyMeons/meon-studio.git "$STUDIO_ROOT"

# 2. 安装独立开源的核心内容转译 Skill（含 preflight-qa.py；也可单独使用或按需替换）
git clone https://github.com/heyMeons/meon-portfolio-case.git ~/.gemini/config/skills/meon-portfolio-case

# 3. 安装依赖、构建前端产物并启动本地控制面（仅监听 127.0.0.1:4390）
cd "$STUDIO_ROOT"
bun install
bun run build
bun run start
```

打开 `http://127.0.0.1:4390` 即可进入工作台。若只需要单独体验内容转译引擎，仅执行步骤 2 即可在 `~/.gemini/config/skills/` 中独立调用 [`meon-portfolio-case`](https://github.com/heyMeons/meon-portfolio-case)。

常用开发与维护命令：

```bash
# 后端热重载 + 前端 Vite 开发服务（127.0.0.1:5173 自动代理 /api 与 /preview）
bun run dev:server
bun run dev:web

# TypeScript 严格类型校验
bun run typecheck

# SSOT 磁盘 → SQLite 幂等对账并全量重跑 QA
bun run scripts/sync-disk-to-db.ts

# 重新打包 Antigravity MCP 插件单文件宿主界面（dist/app.html）
cd $STUDIO_ROOT/antigravity-plugin && bun install && bun run build:ui
```

### 3. 环境变量与本地路径配置

复制 `.env.example` 为 `.env`（已默认 `.gitignore` 忽略），按本机环境按需覆盖以下环境变量：

| 环境变量 | 生效模块 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `STUDIO_PORT` | `server/config.ts` | `4390` | 本地控制面 HTTP/SSE 监听端口（始终绑定 `127.0.0.1`） |
| `MEON_STUDIO_AGY_BIN` | `server/config.ts` | 自动探测 `~/.local/bin/agy` 或 `agy` | 本机 `agy` CLI 路径或可执行名 |
| `MEON_STUDIO_SKILLS_ROOT` | `server/config.ts` | `~/.gemini/config/skills` | Agent Skill 根目录（支持 `~` 展开） |
| `MEON_STUDIO_READONLY_ROOT` | `server/config.ts` | `<STUDIO_ROOT>/data/readonly-inbox` | 可选只读素材归档根目录（仅单向拷贝进沙盒） |
| `MEON_STUDIO_SITE_REPO` | `server/config.ts` | `../my-site` | 目标静态站 Git 仓库路径 |
| `MEON_STUDIO_SITE_URL` / `MEON_STUDIO_SITE_NAME` | `server/config.ts` / `llms.ts` / `publisher.ts` | 空 / `目标站点` | 目标站点公网域名与展示名称 |
| `MEON_STUDIO_DEBUG_URL` / `MEON_STUDIO_DEPLOY_CONSOLE_URL` | `server/site-verifier.ts` | 空 | 可选云端调试预览链接与部署控制台快捷入口（亦可在 UI 中配置） |
| `MEON_STUDIO_PII_PATTERNS` | `server/llms.ts` | 空 | 可选逗号分隔自定义敏感正则/关键词，写入 `llms*.txt` 前自动阻断 |
| `MEON_STUDIO_RELEASE_PASSPHRASE` | `server/publisher.ts` | 空 | 可选 Stage 2 发布 API 口令（UI 物理滑块默认以 `confirmed: true` 触发） |
| `MEON_STUDIO_IDLE_TTL_MS` | `server/index.ts` / 插件 | `0`（独立）/ `600000`（插件托管） | 无活跃请求与任务时的自动休眠空闲超时（毫秒，`0` 表示不自动退出） |
| `MEON_STUDIO_TEARDOWN_GRACE_MS` | `server/index.ts` / 插件 | `60000` | 插件视图关闭后的宽限休眠倒计时（毫秒） |
| `MEON_STUDIO_DIR` / `MEON_STUDIO_PORT` | `antigravity-plugin/mcp-server.ts` | `${PLUGIN_ROOT}/..` / `4390` | Antigravity 插件拉起工作台时的根目录与本地回环端口 |

**规则与档案配置**：

- `config/skills-registry.json`：配置四轨栏目默认绑定的 Skill（相对 `MEON_STUDIO_SKILLS_ROOT` 解析）与本机 `agy` CLI 可用模型选项（默认 `default` 复用本机 CLI 默认模型，亦可通过 `MEON_STUDIO_DEFAULT_MODEL` 指定）。
- `config/profile-llms.json`：可从 [`config/profile-llms.example.json`](./config/profile-llms.example.json) 复制创建，配置 `llms.txt` / `llms-full.txt` 导出的公开概览头部（已忽略不入 Git；缺失时优雅回退至示例模板，并受 `server/llms.ts` PII 断言保护）。
- 线上巡检目标域名与临时调试地址在工作台 `已上线 → 配置检测目标` 中写入本地 SQLite `studio_settings` 表，不入 Git 仓库。

### 4. 项目目录结构

```text
$STUDIO_ROOT/
├── server/                       # 本地控制面后端（11 个 TS 模块，Bun 原生，零框架）
│   ├── index.ts                  # HTTP/SSE 路由（56 接口）、CSRF、路径收敛、同源挂载与空闲休眠
│   ├── config.ts                 # 端口、运行目录与本地工具链路径定义
│   ├── db.ts                     # SQLite WAL（9 表 5 索引）、10 态机、启动自愈与实时反链计算
│   ├── schema.ts                 # MDX 解析与四轨 Frontmatter Zod 契约校验
│   ├── agy-runner.ts             # 单任务 250MB 只读沙盒、agy CLI stream-json 编排与续接修订
│   ├── qa.ts                     # 四层确定性 QA 门禁（契约 / 资产 / 密钥 / preflight-qa.py）
│   ├── evolution.ts              # 7 类语义聚类、按 skillId 串行冷备合并、diff -ruN 与级联回滚
│   ├── lab.ts                    # /lab/ 独立配置管理、图标上传校验与字节级漂移检测
│   ├── llms.ts                   # 基于 published 态生成 llms*.txt 与写盘前 PII 强断言
│   ├── publisher.ts              # 进程级 Git 互斥锁、Stage 1 隔离分支预检与 Stage 2 受控合入
│   └── site-verifier.ts          # 四维并行巡检、5 级出现态归因与单飞本地构建
├── web/                          # React 19 + TypeScript 工作台前端（单线六工位控制室）
│   └── src/
│       ├── App.tsx               # 单线导航状态、连续审阅记忆与全链路脏草稿守卫
│       ├── components/           # Intake / Library / Inspector / Lab / Deploy / Live / Evolution / SlideToConfirm
│       ├── styles/               # tokens.css（冷石墨双色 Token）与 studio.css
│       └── utils/openExternal.ts # 跨 iframe 外链 postMessage 握手与剪贴板降级桥
├── antigravity-plugin/           # Antigravity MCP App 插件（按需启停、CSP 宿主壳与防僵尸清理）
├── schema/                       # 共享契约：content.schema.json & agy-result.schema.json
├── scripts/                      # 离线工具链（SSOT→SQLite 对账器、CMS 外壳确定性清洗器等）
├── config/                       # Skill 注册表与 llms 公开概览配置
├── site/                         # 零构建独立产品交互展示站（离线直接打开 index.html）
├── docs/assets/                  # 双主题矢量架构图与脱敏高清工作台/闸门配图
└── data/                         # 本地运行时数据（忽略不入库：SSOT 内容、SQLite、沙盒、冷备与软删区）
```

---

## 七、独立交互展示站预览

[`site/index.html`](./site/index.html) 是一套零依赖、零构建步骤的独立产品展示站（纯原生 HTML + CSS + JS），包含三处全脱敏可操作体验与双仓库直达入口：

1. **单线工作台模拟舱**：内置自动演示浮层（可一键关闭或随时手动接管），支持切工位、切审阅视口（桌面/`390px` 移动）与画布独立浅/深透传。
2. **双模式安全闸门沙盒**：一键切换「两段式发布闸门（勾选打包 + 拖拽 `88%` 红色物理滑块）」与「Skill 受控进化（清理噪音 → 5 阶段合并 → `unified diff` → 一键回滚）」。
3. **滚动漏斗物理与弹簧手风琴**：实时计算漏斗形变与 12 枚刚体胶囊碰撞堆积，配 6 项核心架构问答与 Meon Studio / `meon-portfolio-case` 双仓库快速复制入口。

可直接双击打开 `site/index.html`，或在项目根目录启动本地静态服务预览：

```bash
python3 -m http.server 8080 --directory $STUDIO_ROOT/site
```

---

<p align="right"><sub>Made by Meon · <a href="https://meon.uno">meon.uno</a></sub></p>
