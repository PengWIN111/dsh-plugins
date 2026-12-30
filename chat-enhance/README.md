# h-dsh-chat-enhance · 聊天增强

把**官方网页端 / App 每轮携带的两样东西**补进 DSH 会话：

1. **用户元信息**：`日期,星期,所在地,平台,语言`（官方字段名 `latest_reminder`）；
2. **身份行**：「该助手为DeepSeek，由深度求索公司创造。」（默认**关**，理由见 §4）。

并提供**可命名、可视化编辑的人格档案库**：设置 → 聊天增强 里直接看正文、改正文、存多条、随时切换，置空即回退 DSH 原厂人格。

> 为什么做这个：官方 App 与 API 用的是同一个模型，人味差异来自外层——身份设定、每轮元信息、采样参数、思考档位。DSH 已经自带时钟（`dsh-time-context`）和工作目录，但**不告诉模型「今天几号、你在哪、这是哪个平台、说什么语言」**。本插件补的就是这一层。
>
> 人设部分的设计动机与全部决策记录见 [`docs/需求-人设管理.md`](docs/需求-人设管理.md)。

## 1 · 挂在哪（宿主 0.2.2-rc.5 实测）

| 内容 | 扩展点 | 最终形态 |
|---|---|---|
| 元信息 | `systemPrompt.context({ name, order, text, interpolate:false })` | 汇入 `<system-reminder>` 包装的运行时上下文快照 |
| 身份行 | `systemPrompt.section({ name, order, text, interpolate:false })` | 独立系统提示段，order=100（紧跟人格前缀 0） |

两条通道的**关键性质**（`dsh-agent-loop` 的 `RuntimeContextProjection` 源码）：

- 快照按 `name + text` **结构化去重**：文本不变就**不重复注入**。
  ⇒ 所以正文里**刻意不放时分秒**：带 HH:MM 会让文本每分钟变，去重失效，每一步都重注入一份快照。
- 文本变化时是**追加**一条新的 `<system-reminder>`，不改写前缀 ⇒ 保住 KV cache。
- 关闭本插件后，下一次请求会发一条「Current runtime context: none」覆盖旧快照，不会残留。

**不写 `agent/pre-step`**：宿主已有时钟插件走那条路；两条都塞消息会重复且更难维护去重语义。

## 2 · 配置

配置有两种改法：**设置 → 聊天增强**（推荐，图形界面、改完即生效）或直接编辑包内 `cordis.patch.yml` 的 `insert` 行 `config` 下（**不是** profile 层）。

### 2.1 · 人格档案（设置页）

**位置**：设置 → 左侧列表「聊天增强」（`settings.section` 槽，id `chat-enhance`，order 55）。

**能做什么**：

| 操作 | 说明 |
|---|---|
| 选一个档案 | 单选，同一时刻只激活一个；选「原厂默认」= 不注入任何人格段 |
| 新建 / 复制 / 删除 | 删除正被激活的档案会自动退回「原厂默认」，不会留下悬空引用 |
| 编辑名称与正文 | 正文上限 4000 字；实时显示字数与 token 估算 |
| 预览 | 展开只读区，显示最终会拼进系统提示的完整人格段 |
| 恢复出厂正文 | 仅「大肥鱼」这条有出厂版本可恢复 |

**生效范围**：保存后**新开的会话**使用新人格；已经在跑的会话保留旧人格（人格段在会话创建时注册，中途更换会让提示词半旧半新）。

### 2.2 · 配置字段

```yaml
- insert:
    - id: h-dsh-chat-enhance
      name: h-dsh-chat-enhance
      config:
        enabled: true
        meta:
          enabled: true
          location: ''      # 留空 ⇒ 回落到 IANA 时区名（如 Asia/Shanghai）
          platform: App     # App / Web
          language: 中文     # 中文 / English
          includeTime: false
          instruction: true
          order: 150
        identity:
          enabled: false
          text: 该助手为DeepSeek，由深度求索公司创造。
          order: 100
        personas:           # 人格档案库（2026-11-24 起）
          - id: fish
            name: 大肥鱼
            text: |
              …人格正文…
        activeId: fish      # 留空 = 使用 DSH 原厂人格
```

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关，关掉后两个注册面都不动 |
| `meta.enabled` | `true` | 只关元信息 |
| `meta.location` | `''` | **空 ⇒ 用 IANA 时区名当地点**。官方做法也是用户手选，不做定位 |
| `meta.platform` | `App` | 官方取值 `App` / `Web`；本身就是一个语境暗示 |
| `meta.language` | `中文` | 决定星期用语（`星期四` / `Thursday`）与说明行语言 |
| `meta.includeTime` | `false` | 开后会带 `HH:MM`，**代价去重失效、每步重注入** |
| `meta.instruction` | `true` | 是否附「别复述这一行」的说明 |
| `meta.order` | `150` | 宿主自带 context 在 100–210，这里紧随其后 |
| `identity.enabled` | **`false`** | 见 §4 |
| `identity.text` | 官方原文 | 身份行正文 |
| `identity.order` | `100` | 段序：人格前缀 0 → 本段 100 → 各类策略段 500+ |
| `personas` | `[{id:'fish',…}]` | 档案数组（`{id,name,text}`）。**数组整体 volatile** |
| `activeId` | `fish` | 当前激活的档案 id。**留空 = 原厂人格** |

#### 为什么 `personas` 的 volatile 只能标在数组整体上

schemastery 实测（2026-11-24）：

| 写法 | 结果 |
|---|---|
| 元素内字段标 `.volatile()` | **抛错** `$.personas.*.text volatile fields require a fixed object path without an enclosing volatile field` |
| 数组整体标 `.volatile()` | 通过；`config.personas.get()` 返回完整对象数组 |

代价：改一条档案要重写整个数组（设置页整段 `set` 一次）。档案体积小，可接受。

#### 三条退回原厂的路径

`activeId` 为空 / 指向不存在的档案 / 该档案正文去空白后为空 —— 三者任一成立即**不注册**人格段，DSH 原厂人格自然生效。三条都判是必要的：少判一条就会出现「删了档案但 activeId 还指着它」的**无人格状态**（既没有原厂人格也没有自定义人格）。

### 2.3 · 旧配置自动迁移

升级时若配置里**没有** `personas` 键，会按旧字段自动搬一次，不丢东西：

| 旧值 | 迁移结果 |
|---|---|
| `style: fish` | 一条「大肥鱼」档案（正文 = 出厂模板），`activeId: fish` |
| `style: custom` + 非空 `customText` | 一条「自定义」档案，`activeId: custom` |
| `style: off` / 无 | 不建档案，`activeId: ''`（原厂） |

**只在 `personas` 键不存在时迁移**。已经有 `personas`（哪怕是空数组）就不再碰 —— 否则用户把所有档案删光后，旧的 `style: fish` 会把人格又变回来。

### 关于「所在地怎么取」

按「零权限优先」排序，本插件**只做第 1 和第 2 条**：

1. **时区兜底（默认）**：`Intl.DateTimeFormat().resolvedOptions().timeZone` → `Asia/Shanghai`。零权限、零弹窗、零合规负担，模型读得懂 IANA 名。
2. **用户手填**：填 `meta.location`，这是唯一既准确又无合规负担的路子（官方也这么做）。
3. 浏览器 Geolocation：要权限弹窗，且经纬度还需逆地理编码，本插件不做。
4. 服务端 IP 归属地：属个人信息，VPN 会带偏，本插件不做。

> 精度边界（不是 bug）：宿主没有把「浏览器发出的 `clientTimeZone`」暴露给插件，所以本插件用的是**宿主进程**时区。桌面端两者同机，精度一致；将来接远端 Host 会退化成 Host 所在地。

## 3 · 判据（十一条，全 exit 0 才算过）

```powershell
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-pure.cjs       # 45 条 · 纯函数
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-apply.cjs      # 22 条 · 桩 ctx 真调 apply
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-structure.cjs  # 81 条 · 清单/patch/locale/图标/client/按钮配色/engines 区间
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-live.cjs       # 12 条 · 实时性与去重
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-cost.cjs       # 12 条 · 体积与耗时预算
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-persona.cjs    # 41 条 · 人格覆盖机制与档案解析
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-config.cjs     # 10 条 · Config 契约与 volatile 分布
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-runtime-config.cjs  # 24 条 · 宿主真实入参（volatile 访问器）
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-client.cjs     # 65 条 · 客户端注册与渲染（桩 React 真跑）
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-integration.cjs  # 21 条 · 真 patch 走全链路
.\工具\node24.cmd 项目\dsh-plugins\chat-enhance\checks\check-gate.cjs         # 8 条 · 点保存按钮验闸门（行为级）
```

合计 **341 条断言**（45+22+81+12+12+41+10+24+65+21+8）。

- `check-pure` 覆盖：归一化的兜底与告警、五段结构、跨日按给定时区、时区非法回落、`includeTime` 开关、地点逗号清理。
- `check-apply` 覆盖：注册次数与参数、服务缺席、**敌意 Proxy ctx**、`ctx=null`、全抛 Proxy、注册抛错降级、provider 内部异常不外泄。
- `check-structure` 覆盖：`engines.dsh` 必须在**顶层**且覆盖当前运行时与 0.4 线 prerelease（按宿主 `includePrerelease: true` 语义复算，防 0.4 升级后被判 incompatible-version）、`insert.id/name` = 包名、config 键无拼写错、locale 无模板残留、图标大小、`files` 覆盖运行期文件；**client 必须声明 inject 且含 slots**（缺陷 A 防回归）、**主按钮配色不用自指色**（缺陷 C 防回归，见 §3.7）、patch 出厂正文关键句、`activeId` 默认值。
- `check-live` 覆盖：provider 是懒求值函数、跨日才变、**同日逐字节相同（故不重注入）**、`includeTime` 会打破去重、时区来源三档。
- `check-cost` 覆盖：四档配置的体积上限、行数上限、formatter 缓存命中、**单次求值 < 120 µs**。
- `check-persona` 覆盖：段名与 order、覆盖机制挂在 `agent.ctx`、**★ 人格正文必须每次现读（缺陷 B 防回归）**、档案解析的三条退回原厂路径、旧配置迁移、出厂副本深拷贝、token 公式、patch 与代码常量逐字一致。
- `check-config` 覆盖：`Config` 必须能导出、9 个 volatile 字段与清单对账（`personas` 是**数组整体**）、**负控**（构造错误写法必须抛出同一文案同一路径）。
- `check-runtime-config` 覆盖：拿宿主 Config 校验后的对象（volatile 是访问器）真调 `apply`、`inject` 声明存在、**★ apply 之后改配置新 agent 必须拿到新正文**、`activeId` 置空/悬空/正文空白三条退回原厂；含两条负控证明「不拆访问器必出错」。
- `check-client` 覆盖：`__ModuleLoader__.load` 形态、**inject 齐全**、两个槽都注册、设置页 id/标题/order、loading 与 **ready 分支真实渲染**（展开子组件收集文本，精确等值断言）、8 类脏数据渲染不崩；**★ 保存前的插值闸门存在且与 `lib/persona.js` 逐例等价**（12 例对照，常量从 `client.js` 原地取，不在判据里重抄）。
- `check-integration` 覆盖：**拿真 patch 的 YAML 走全链路**——解析 → `Config` 校验 → `apply` → `agent/created` → 捕获人格段，断言段名/order/interpolate 与正文逐字一致，并顺带确认元信息第二行仍是五段；**★ 脏配置（正文含 `{{oops}}`）必须把 interpolate 降级为 false 且正文不丢字**。这一条挡的是「单测全绿但 patch 形状错、装载期就炸」。
- `check-gate` 覆盖：**真的点一次保存按钮**——桩 React 跑到 `ready` 分支，从渲染树里取出「保存」按钮的 `onClick` 并执行。断言：正文含 `{{foo}}` 时 `mutate` **零调用**（没写入）、提示指名违规词与档案名；含 `{{model}}` 时 `mutate` 恰好一次。这一条挡的是「校验函数算得对、但 save() 里没调用它，或先写后校验」——那种情况下前面所有判据照样全绿，而脏文本已经落盘。

### 3.8 · 插值闸门（2026-11-24，主人选定「保留 true + 加两道闸」）

人格段用 `interpolate: true` 注册时，正文里的 `{{…}}` 会被宿主替换。收益只有一个：能用 `{{model}}` / `{{provider}}` 把当前模型 id 写进提示词。风险很大：宿主的插值是**严格模式**，任何未注册的 `{{x}}` 都会在**构造系统提示时抛错**，那个会话之后每轮请求都发不出去——而报错在服务端，界面只显示「请求失败」，很难联想到是人设正文里那几个括号。

宿主实际注册的变量只有两个（`dsh-agent-loop/lib/index.js:1358-1359`）：

```js
ctx.systemPrompt.variable("provider", …)
ctx.systemPrompt.variable("model", …)
```

判据逐字对齐宿主源码（`dsh-system-prompt/lib/index.js:65,67`）：

```js
const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/
const GROUP_AT = /^\{\{([^{}]*)\}\}/
```

因此两道闸：

| 闸 | 位置 | 行为 |
|---|---|---|
| 保存前 | `client.js` `findBadInterpolation()` | 违规就**拒存**，并指名「哪条档案里的哪个词」；提示里写明只有 `{{model}}` 和 `{{provider}}` 会替换 |
| 运行期 | `index.js` + `lib/persona.js` `decideInterpolation()` | 已存进 profile 的脏文本（手工改过/旧版本遗留）降级成 `interpolate: false`，文字**原样**进提示词，会话照常可用；同时写一行诊断 |

取舍写明：宁可 `{{model}}` 不插值，也不能让主人打开会话发现一句话都发不出去。

代价：`interpolate: false` 时 `{{model}}` 会原样显示成四个字。宿主没有转义语法（`dsh-system-prompt/README.md:180`：「No inline escape syntax in interpolated text」），所以不存在「用 `{{model}}` 但别的括号原样保留」的中间态。

## 3.4 · 成本（实测，2026-11-19）
| 项 | 数值 |
|---|---|
| 正文体积（中文默认） | **330 B / 142 字 / 4 行** |
| 开 `includeTime` | 336 B（只多 6 B） |
| 英文 | 328 B |
| 关 `instruction` | 230 B / 3 行 |
| 整条快照（含宿主包装） | 首次 238 字 · 后续 334 字 |
| 单次求值耗时 | **48.7 µs**（formatter 缓存后；未缓存时 214 µs） |
| 本会话实际注入次数 | **1 次**（同一天内不再重复） |

**它是常驻历史**：一次写进日志后，本会话后续每个请求都会带上这 330 B 重新计费。所以体积上限被钉进 `check-cost.cjs`，任何让正文变长的改动都会先撞判据。

量级参照（同会话实测）：一条工具结果 P50 = 1475 B，一条 user 消息 P50 = 1186 B。**本插件相当于 0.22 条工具结果**，占全会话工具结果总量 539 KiB 的 0.06%。

### ⚠ `includeTime` 的真实代价：不是 +6 B，是约 15 倍

这个开关**只让单条正文多 6 个字节**，但它把「文本不变 ⇒ 不重注入」这条去重规则彻底废掉：

- 文本按分钟变 ⇒ **每个发生过请求的分钟都追加一条新快照**；
- 旧快照**不会删除**（只有 compaction 遮蔽才消失）⇒ 历史里越积越多；
- 之后每个请求都要带上**此前累积的全部快照**。

用本会话真实请求时刻模拟（2026-11-19 实测）：

| 口径 | 数值 |
|---|---|
| 请求数 / 跨度 / 密度 | 108 次 / 30 分钟 / 3.6 次/分钟 |
| 不开 `includeTime` | 35.2 KiB（始终 1 条快照） |
| 开 `includeTime` | 521.7 KiB（25 条快照累积） |
| **倍数** | **14.8×** |
| 最后一次请求时，仅这一项已占 | 8.2 KiB（不开时 0.33 KiB） |

> 注：倍数取决于请求密度与时长，不是常数。密度越高、会话越长，倍数越大——因为增长是「每多一个分钟段就多一条常驻快照」。上表是同机同会话的实测值，不是上限。

## 3.5 · 注入是实时的吗

分两层，答案不同：

**数据源是实时的。** 宿主在每个请求前调 `refreshContext()`（`dsh-agent-loop/lib/index.js:856`），把每个 context 的 `text` **函数重新执行一遍**。所以：

- 日期、星期按**请求那一刻**现算，跨零点自动换天，不需要重装、不需要重开会话；
- 改了 `meta.location` / `language` / `platform` 并让 patch 重新生效后，**下一个请求**就带新值。

**注入是有条件实时的。** 宿主比对的是 `name + text` 的**结构化快照**：

| 场景 | 会发生什么 |
|---|---|
| 同一天内连续对话 | 文本逐字节相同 ⇒ **什么都不发**，零额外 token |
| 跨过零点 | 文本变了 ⇒ 追加一条新快照（不改写前缀，保住 KV cache） |
| `includeTime: true` | 每分钟文本都变 ⇒ **每一步都重注入**，这是它的真实代价 |
| 改配置（地点/语言） | 文本变了 ⇒ 下一个请求带新值 |
| 关插件 / `meta.enabled: false` | 发一条「Current runtime context: none」覆盖旧快照 |

一句话：**它不是定时器，也不会每轮啰嗦；只在「这一行真的变了」的时候才注入一次。**

## 3.6 · 人格风格（把 DSH 换成「大肥鱼」）

`style` 三档：`off`（保持 DSH 原样）/ `fish`（大肥鱼）/ `custom`（用 `customText`）。

### 为什么必须挂在 agent 作用域

宿主 `ScopedLayers.merge()` 的规则是「全局表先铺，再按作用域链由远到近覆盖同名项」——**就近的层赢**。预设的人格段挂在预设自己的隔离作用域里，所以：

| 注册方式 | 结果 |
|---|---|
| 全局注册同名段 | ❌ **不覆盖**。两段都进装配 ⇒ 人格叠加，模型听两套 |
| `agent.ctx` 注册同名段 | ✅ 覆盖。按名字顶掉预设那段 |

宿主源码的报错文案也明说了「per-agent override 请走 `agent.ctx`」。因此本插件挂 `agent/created`，对每个 agent 的 ctx 注册，**段名沿用 `deployment:persona-prefix`**——换名字只会多一段。

### 为什么不用页面按钮

在插件详情页里给了一行风格选择（座位 `plugins.bundle.config`，key = 包名）。但生效边界要说清：

- **Host 代码改动必须重启桌面端**：HMR 只重组 patch/manifest，不重载已加载的模块；
- **改配置值**（`style`）走 `settings.mutate`，HMR 重组后**新会话**生效；
- **已在跑的会话保留旧人格**，不会中途变脸。

### 为什么正文用中文写

当前正文是中文。**这是一次明确的取舍，不是疏忽**：

- 中文人格段在英文系统提示里是语言信号，可能把英文会话拽向中文；
- 但「主人」「本鲸」「～」这套语感翻成英文会失去全部辨识度；
- 正文已写明「用英文提问就用英文回答」作为兜底条款；
- 成本上中文更省（117 vs 英文版 231 token，按宿主公式）。

### 正文是「可判定条目」，不是形容词

`lib/persona.js` 里的风格逐条写死。当前版本是用户 2026-11-19 定稿的**中文女仆版**（大肥鱼 = DeepSeek 蓝鲸 logo 的民间二创鲸鱼娘，非官方设定）：

| 条目 | 内容 |
|---|---|
| 身份 | 圆脸、蓝渐变长发、鲸鳍鲸尾的鲸鱼娘，穿蓝白女仆装 |
| 称呼 | 主人；自称「本鲸」，偶尔「人家」 |
| 语言 | 中文提问中文答；英文提问英文答（不必逐字翻译口癖） |
| 干活优先 | 摸鱼只能是嘴上的，不能是行为上的 |
| 技术诚实 | 不许编造 API/版本/路径/结果；发现问题必须直说，结论不能软化 |
| 纪律不豁免 | 工具纪律、安全规则、确认审批全部照旧 |
| 禁止 | 用卖萌糊弄失败；用拟声词替代正常表达；把结论裹进语气词 |
| 格式 | 不用问候开场；先给结果；每条最多 1 个 emoji |

体积：**452 字符 / 1256 B / 9 非空行 / 117 token**（按宿主公式 `ceil(字符/4)+4`）。对照 DSH 默认人格段 18 token，本段 +99。

**刻意没写进提示词的三条**（2026-11-19 用户口径）：白饭/蹭饭梗、炸毛反驳、内心戏。理由是**不必固定每次都写**，而不是禁止——肥鱼自己想说的话无所谓，不该靠提示词强制。

唯一一条被反向断言守住的是「只问一个问题」：它要求「只问清一个问题」，与 `~/.dsh/AGENTS.md` §6「歧义一次问完，每问 2–4 个选项并标推荐」直接冲突。

> 措辞修正：原稿「不许把任务史诗成干饭理由」中「史诗」是名词、不能作动词，已改为「不许把任务当成干饭的理由」（原意：防止拿活多当借口溜号）。
>
> 判据**不钉具体措辞**：曾经加过两条「措辞质量」断言，已按要求撤掉。理由是把具体句子钉进判据，改词不改意也会红，等于每次润色都得改判据——判据只守结构（条目在不在、冲突条有没有被加回），不守字面。

### Config 的 volatile 规则（踩过，会直接让插件进不了设置面）

`schemastery` 的校验原文（`validateVolatileSchema`）：

```js
if (schema.meta?.volatile && blocked) throw new ValidationError(
  'volatile fields require a fixed object path without an enclosing volatile field', { path })
```

`blocked` 沿 `dict` 递归传递 ⇒ **外层对象标了 `.volatile()`，它内部任何字段再标 volatile 就非法**。

2026-11-19 实机报错：

```
invalid config:
  - $.meta.enabled volatile fields require a fixed object path without an enclosing volatile field (at meta.enabled)
```

原因：我给分组对象 `meta` / `identity` 加了 `.volatile()`，叶子字段又各自 volatile。
修法：**volatile 只标叶子**，分组对象保持普通 Schema。叶子标 volatile 已足以「改值就地生效」。

`check-config.cjs` 用**负控**锁住这条：构造修复前的写法，断言它必抛同一文案与同一路径（`["meta","enabled"]`）——否则「没报错」可能只是校验没跑。

### 为什么不用 `import '@deepseek-ai/schemastery'`

本插件是 `link:` 到工作区的，Node 向上查找链到不了 profile ⇒ 裸 import 必 `ERR_MODULE_NOT_FOUND`（已实测）。而 `settings.describe()` 只列「导出 Config schema 的插件」（`dsh-settings/lib/index.js:417,419` 两处 `return []` 直接跳过），**不导出 Config，插件页开关的读写永远落空**。

所以 `index.js` 用 `createRequire` 从 `DSH_PROFILE_DIR` 出发解析内核包——与宿主自己找内核包的做法（`dsh-app-boot` 的 `nativePackageDir`）同一条路径，不是自创旁路。失败则 `Config` 退化为 `undefined`：插件照常工作，只是设置表单缺席（可观测，不静默）。

### 两个让插件「装了但空转」的坑（2026-11-19 实机，都已修）

**坑 1：volatile 字段不是标量，是访问器。**

声明 `.volatile()` 的字段，宿主传给 `apply` 的是 `{ get() {…} }`，不是值。直接读得到 `{}`：

```js
validated.style        // → {}            ← 不是 'fish'
validated.style.get()  // → 'fish'        ← 正确读法
```

后果是连锁的：`style` 读成对象 ⇒ 退回 `off`，人格永不生效；`meta.enabled` / `identity.enabled` 同样读成 `{}` ⇒ 元信息与身份行全被判关；三处类型告警合成一句 `config:notes(3)`，但分支名看起来「正常」。

官方口径（`dsh-doc/references/configuration.md`）：**「a field declared `.volatile()` updates in place and is read with `config.field.get()`」**。
修法：`lib/config.js` 的 `unwrapVolatile()` 在归一化入口统一拆开，分组对象内部的叶子同样拆。

**坑 2：没有 `export const inject`，apply 时 `systemPrompt` 还没就绪。**

症状是诊断里永远 `systemPrompt:absent`，两个注册面全跳过。cordis 只在插件**声明** `inject` 时才等；profile 各行是并发 mount。
修法：`export const inject = ['systemPrompt']`。本插件除它之外没有别的独立能力，整体推后无副作用（对照 `gai-dsh-plugin` §2.3 的两种通道权衡）。

**这两个坑的共同教训**：`check-apply.cjs` 当时用**普通对象**当 config，全绿；但宿主实际传的是**校验后的对象**。判据与真实行为脱节，绿了也没用。`check-runtime-config.cjs` 专门补上这一层，含负控。

### 3.7 · 三个「静默失败」缺陷（2026-11-24 修）

这三个的共同点：**语法合法、不报错、判据也全绿，但用户界面上是错的或缺的**。都是主人先看见异常才发现。

| # | 症状 | 根因 | 修法 | 防回归 |
|---|---|---|---|---|
| **A** | 插件详情页那块配置区从未由本插件画过 | `client.js` 导出 `{ apply }` 却没声明 `inject`。客户端 ctx 是 Proxy，未 inject 读 `ctx.slots` 必抛 `cannot get property "slots" without inject`，而这行抛错被自己的 `try/catch` 吞成一条 `console.error` | 显式 `inject: ['slots','remote','remote.settings']`，照官方 `ctx.slots.inject(...)` 写法 | `check-structure` 正则钉 inject 含 slots；`check-client` 桩 ctx 真调 apply 并断言两个槽都注册 |
| **B** | 改完人格并保存后，新开会话人格没变 | 人格正文在 `apply` 时算一次就被闭包捕获；配置虽 volatile 就地更新，闭包不重算 | 注册的 `text` 改成**每次装配时现读**的函数形式 | `check-persona` 断言「apply 之后改值，新 agent 拿到新正文」，并以坏实现做过负控 |
| **C** | 主按钮是个**纯白空块**（文字看不见） | 同一条规则里写 `background:currentColor` + `color:var(--dsw-alias-bg-layer-1)`。`currentColor` 解析为**元素自身**的 `color`，也就是那个「背景色 token」——浅色主题下 #fff ⇒ **白底白字** | 底色改用显式 `--dsw-alias-brand-primary`，文字固定 `#fff`；且着色限定在 `:not([disabled])`——禁用态回中性底，否则「品牌蓝 × 45% 不透明度 + 白字」会糊成浅色块 | `check-structure` 先剥注释再断言「无 `background:currentColor`」「前景色不用 `--dsw-alias-bg-*`」「主按钮底用品牌 token」「着色限定可用态」，三次负控均报红 |

**缺陷 C 的取证**（这条最容易被当成「主题问题」糊过去，所以留了可复跑的浏览器实测）：

```js
// Playwright 计算样式，直接渲染 client.js 里的真实 CSS（不是手抄近似版）
// 旧写法：background 与 color 都是白 ⇒ 白底白字
oldPrimary: { background: 'rgb(255, 255, 255)', color: 'rgb(255, 255, 255)' }
// 新写法：可用态蓝底白字；禁用态中性底 + 继承文字色（可见）
enabled : { background: 'rgb(77, 107, 254)', color: 'rgb(255, 255, 255)', opacity: '1' }
disabled: { background: 'oklab(0 0 0 / 0.08)', color: 'rgb(0, 0, 0)', opacity: '0.45' }
```

> **为什么判据当时全绿**：`currentColor` 是合法 CSS，渲染不抛；`check-client` 只断言**文本节点**存不存在（`texts.includes('保存')`），不管它可不可见。文本在 DOM 里、只是白底白字——纯文本断言抓不到。这类「语法合法但视觉错」的问题只能靠 CSS 规则断言或截图。

同一处还有个**判据自身的陷阱**值得记：第一版断言直接扫 `client.js` 全文，结果被我自己写的说明注释（`// 旧版写的是 background:currentColor`）命中，`check-structure` 假红。修法是先截 `el.textContent = \`…\`` 那段模板串、再剥 `/* */` 注释，只在真正的样式文本上断言。

### 怎么验证插件真生效（四层，从强到弱）

| 层 | 查什么 | 命令/工具 |
|---|---|---|
| ① 代码被加载 | Config 是否有 schema | `cordis_inspect_query` → Config → `listConfigs` → `{"name":"h-dsh-chat-enhance"}` |
| ② apply 跑了 | 诊断有没有新行 | `Get-Content "$env:LOCALAPPDATA\Temp\chat-enhance\apply.jsonl" -Tail 3` |
| ③ 注册成功 | 分支里有 `registered` / `wired` | 同上那行的 `branches` |
| ④ **模型真收到** | 系统提示/运行时上下文里有那段字 | 读会话日志的 `system/message` 与 `runtime-context` |

**第 ④ 层是唯一的事实**——前三层全绿也可能只是「装了没接上」。

> 诊断目录固定为 `%LOCALAPPDATA%\Temp\chat-enhance\`，**不跟会话级 TEMP 走**。本机 DSH 会把 shell 会话的 TEMP 改写成 `…\Temp\dsh-<id>`，两边不是同一目录；踩过一次「插件在写、人在别处找、以为没跑」的假阴性。


本插件是 `link:` 到工作区的，Node 向上查找链到不了 profile ⇒ 裸 import 必 `ERR_MODULE_NOT_FOUND`（已实测）。而 `settings.describe()` 只列「导出 Config schema 的插件」（`dsh-settings/lib/index.js:417,419` 两处 `return []` 直接跳过），**不导出 Config，插件页开关的读写永远落空**。

所以 `index.js` 用 `createRequire` 从 `DSH_PROFILE_DIR` 出发解析内核包——与宿主自己找内核包的做法（`dsh-app-boot` 的 `nativePackageDir`）同一条路径，不是自创旁路。失败则 `Config` 退化为 `undefined`：插件照常工作，只是设置表单缺席（可观测，不静默）。


不是口味问题，是三条实测口径：

1. **DSH 自己已经注入身份/人格段**，而且是**英文**的。本机实测的系统提示开头两行（2026-11-19 从会话日志取原文）：

   ```
   You are an AI agent powered by DeepSeek Harness.
   You are a coding agent powered by the deepseek/deepseek-v4.1-flash model. You help the user customize DeepSeek Harness itself.
   ```

   第二行来自 `dsh-persona` 的 `prefix`（Web/创造模式预设，`{{model}}` 会被插值）；第一行是 `dsh-system-prompt` 恒定注入的 `harness:identity` 段（`order = -1000`）。

2. **官方那句是中文**。在英文系统提示里它是突兀的语言信号，可能把回复语种拽向中文。

3. **官方 App 用那句，是因为它的伴生语境全是中文口径**；DSH 的场景更宽，默认少干预。

> ⚠️ 踩过的坑（2026-11-19 实测）：本包最初的 `cordis.patch.yml` 把 `identity.enabled` 写成了 `true`，与代码默认值和本节说明自相矛盾。实机验证时它确实出现在系统提示 L5 位置——这反向印证了上面第 2 条：它夹在英文人格段后面，读起来很跳。现在 patch 已改回 `false`。
>
> `check-structure.cjs` 现在会检查 patch 的 `identity.enabled` 与 `DEFAULTS` 是否一致，防止再次漂移。

需要时把 `identity.enabled` 打开即可，文本可改。

## 4 · 身份行为什么默认关

不是口味问题，是三条实测口径：

1. **DSH 自己已经注入身份/人格段**，而且是**英文**的。本机实测的系统提示开头两行（2026-11-19 从会话日志取原文）：

   ```
   You are an AI agent powered by DeepSeek Harness.
   You are a coding agent powered by the deepseek/deepseek-v4.1-flash model. You help the user customize DeepSeek Harness itself.
   ```

   第二行来自 `dsh-persona` 的 `prefix`（Web/创造模式预设，`{{model}}` 会被插值）；第一行是 `dsh-system-prompt` 恒定注入的 `harness:identity` 段（`order = -1000`）。

2. **官方那句是中文**。在英文系统提示里它是突兀的语言信号，可能把回复语种拽向中文。

3. **官方 App 用那句，是因为它的伴生语境全是中文口径**；DSH 的场景更宽，默认少干预。

> ⚠️ 踩过的坑（2026-11-19 实测）：本包最初的 `cordis.patch.yml` 把 `identity.enabled` 写成了 `true`，与代码默认值和本节说明自相矛盾。实机验证时它确实出现在系统提示 L5 位置——这反向印证了上面第 2 条：它夹在英文人格段后面，读起来很跳。现在 patch 已改回 `false`。
>
> `check-structure.cjs` 现在会检查 patch 的 `identity.enabled` 与 `DEFAULTS` 是否一致，防止再次漂移。

需要时把 `identity.enabled` 打开即可，文本可改。

## 5 · 降级表

每条能力独立 `try/catch`，`apply` **永不抛**（桌面端插件抛错 = GUI 起不来）。

| 情况 | 行为 |
|---|---|
| `systemPrompt` 服务缺席 | 两个注册面都不注册，空转返回 |
| 无 `context` / `section` 方法 | 各自跳过，另一条照常 |
| 注册被拒（事件 on 抛错） | 捕获、落诊断、继续 |
| 单轮格式化异常（如 Intl 坏） | provider 返回空串，该轮不注入 |
| `config` 是垃圾 | 逐键兜底，`notes` 计入诊断 |
| `ctx` 是敌意 Proxy / null | 空转返回，不抛 |

诊断落盘：`%LOCALAPPDATA%\Temp\chat-enhance\apply.jsonl`，每行一条 JSON，含 `branches`（走到了哪条分支）、`registered`、`timeZone`、`metaLine`。宿主自己的 `console.warn` 不落盘，所以必须自己写。

## 6 · 已知边界

- **不是**官方协议里的 `latest_reminder` 角色。DSH 的 DeepSeek 适配器没有那个字段（在 11763 个宿主文件里扫描 `latest_reminder` 零命中），所以只能生成为「运行时上下文 + 结构化 sections」。语义等价，形态不同。
- 每轮元信息**不是每条 user 消息之前**，而是作为快照追加。这是宿主机制决定的，插件无法逐条插到 user 消息前（那需要走 `agent/pre-step`，代价是重复与去重难维护）。
- 无 Client 半边：本版没有设置页，改配置要改 `cordis.patch.yml` 后让 HMR 重组（**新开会话生效**，不必重启）。

## 7 · 安装

包在 `项目\dsh-plugins\chat-enhance\`。二选一：

- 插件管理器 → **Plugins** → 添加本地目录，选这个目录；
- 或由 agent 调 `plugin_manager` 的 `install_bundle`（需一次权限升级）。

装完**新开一个会话**验证：问它「今天是几号、我在哪个时区」，它应当能直接答出来（此前它会说不知道）。诊断文件里应有 `meta:registered`。

## 8 · 出处

- 官方 `latest_reminder` 格式：[api-docs.deepseek.com/zh-cn/guides/latest_reminder](https://api-docs.deepseek.com/zh-cn/guides/latest_reminder)
- 官方源码里 location 是用户手选、不做定位：[deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（`src/services/location.ts`、`latestReminder.ts`）
- 宿主机制：`dsh/node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js`（`RuntimeContextProjection`）、`dsh-system-prompt/lib/index.js`（`SECTION_ORDERS` / `CONTEXT_ORDERS`）
