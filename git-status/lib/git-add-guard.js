/**
 * h-dsh-git-status · lib/git-add-guard.js —— 「暂存整个工作区」的原生 guard（**规则本体**）
 *
 * 2026-11-03 从 `项目\个人superagent\local-personal-superagent\lib\guard-registry.js` 段 4
 * **原样搬来**（用户拍板：把 git add -A 这条硬约束从业务插件剥离，放进独立的 git-status 插件）。
 * 语义**一字未改**：同步、返回字符串即拒、`undefined` 放行、永不抛、fail-open ＋
 * `stats.unreadable` 计数、`lastHit` 只留 tool/hit。判定核心与 `工具\hooks\git-add-guard.cjs`
 * 的 `verdictOf` 仍**逐字同构**，由 `test\guard-git-add.contract.test.js` 用同一张用例表做两核同判。
 * （保留分号风格以便与来源逐字比对 —— 本包其它文件不用分号，**故意不统一**。）
 *
 * ── 一 · 宿主原生 guard 是什么形态（一手取证 · 2026-11-03）───────────────────────
 *   · seam：**`ctx.tools.guard(fn)`** —— `dsh-tools/lib/types/index.js:531-533`
 *       · plain ctx 注册 ⇒ 全局；`agent.ctx` 注册 ⇒ 只对该 agent（同文件 `:522-527`）
 *       · **同步**回调；**返回字符串即拒**、返回 `undefined` 放行（`:528`）
 *       · 返回的 disposer 就是「那一次注册」的精确回收器（HMR / 卸载靠它）
 *   · 调用点：同文件 `:896` —— `tools/pre-execute` 瀑布与 `ask` 之后才跑 guard，
 *     拒因原样包成 `Error: <reason>` 回给模型（`:899-906`）；`:197-204` 层内按注册顺序取
 *     第一个拒因 ⇒ **单调**：任何 guard 都不能 force-allow 别的 guard 已拒的调用。
 *   · 回调能拿到的：`:830` `{ ...base, arguments: deepFreeze(detached) }`，`base.name` 是工具名。
 *     **pwsh / bash 的命令串就在 `exec.arguments.command`**（Claude 桥接那一份等价字段是
 *     `payload.tool_input.command`，见 `工具/hooks/git-add-guard.cjs` 的 `decide()`）。
 *
 * ── 二 · 官方原型有没有对应物（项目纪律 #0）──────────────────────────────────────
 *   **有，且形态完全一致**：`src__app__sessions.ts:264`
 *     `agent.ctx.tools.guard(execution => noWait(execution, () => this.routed(agent)))`
 *   同文件 `:293` 亦为 `agent.ctx.tools.guard(() => … '…' : undefined)`。
 *   ⇒ 照官方形状抄，**没有任何自研注册机制**。
 *
 * ── 三 · 为什么这条约束不放在业务插件里（2026-11-03 用户拍板）────────────────────
 *   git add 是**工作区级**约束，与「个人 superagent 的工单/派发」没有关系；
 *   挂在业务插件上 ⇒ 该插件被禁用时硬约束一起消失。放进本插件（未提交角标，天然属于
 *   「git 纪律」这一层，且 profile 已双登记）＝职责归位。
 *   ⚠ **迁移最容易出的错不是搬漏，而是两边都还装着** ⇒ 同一条命令被判两次、两个日志各写
 *     一份。`工具\hooks\git-add-guard.cjs` 的 `--check` / `--native-probe` 里有专门的
 *     反向断言：superagent 侧只要还出现 `createGitAddGuard` / `gitAddVerdictOf` 就报红。
 *
 * ── 四 · 失败策略（与写域守卫**故意不同**，别照抄）──────────────────────────────
 *   本守卫 **fail-open**：`exec` 形状读不懂 / `arguments` 缺命令串 ⇒ 放行并计入
 *   `stats.unreadable`。理由：写域守卫 fail-closed 的代价是「Worker 写不了文件」，
 *   而本守卫 fail-closed 的代价是「**所有** shell 命令全被拒」——宿主升级一改 exec 形状
 *   就会让整个会话瘫痪，那比漏拦一条 `git add -A` 严重得多。
 *
 * ── 五 · 已知绕过面（不假装挡住）──────────────────────────────────────────────
 *   `run_code`（PTC 模式）里拼出的命令、`cmd /c`/`pwsh -Command` 二段解析、`git -c … add`、
 *   `git add` 被 `|` 喂进 `xargs`、以及任何不经 `pwsh`/`bash` 工具的写入。本守卫只覆盖
 *   **模型直接发给 shell 工具的命令串**——这正是旧 hook 的覆盖面，不缩也不夸。
 */

/** 原生 guard 侧要判的 shell 工具名（与 `工具/hooks/hooks.json` 的两个 matcher 逐字一致） */
export const GIT_ADD_TOOLS = Object.freeze(['pwsh', 'bash']);
/** 两段上线：`audit` 只记 would_deny 不拦，`deny` 才拦（与写域守卫同一套语义） */
export const GIT_ADD_MODES = Object.freeze(['audit', 'deny']);
/** shell 工具承载命令串的键名 */
const GIT_SHELL_CMD_KEYS = Object.freeze(['command', 'cmd', 'script', 'commandLine', 'command_line', 'cmdline']);
/** 裸的全量目标（不带前导 `-`，所以单独一张表） */
const GIT_BARE_DANGER = new Set(['.', ':/', '*']);

/** 普通对象判定（排除 null / 数组 / class 实例） */
function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * 按 shell 分隔符（`\n` `&&` `||` `;` `|` `&`）切段，**同时**产出一份「引号内已遮成 \u0001」的
 * 副本。两份逐字符对齐（长度相同、下标可直接复用）。
 *
 * 为什么要遮：`git commit -m "禁用 git add -A"` 里的 `git add -A` 是**描述**，不是命令。
 * 旧实现只把引号替换成空格、内容照留 ⇒ 会把提交说明里的字样当成命令拦下来（假红）。
 * 遮住引号内容后，`git add` 只有在**引号外**才算命令词；而 `git add "-A"` 的 `git add`
 * 在引号外、参数 `"-A"` 从原文取 ⇒ 仍然正确判为危险（既有正向用例不许回退）。
 */
function splitShellSegments(command) {
  const segs = [];
  let raw = '';
  let masked = '';
  let quote = null;
  const push = () => {
    segs.push({ raw, masked });
    raw = '';
    masked = '';
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote !== null) {
      raw += ch;
      if (ch === quote) {
        quote = null;
        masked += ch;
      } else {
        masked += '\u0001';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      raw += ch;
      masked += ch;
      continue;
    }
    if (ch === '\n') {
      push();
      continue;
    }
    if (ch === ';' || ch === '&' || ch === '|') {
      raw += ch;
      masked += ch;
      const next = command[i + 1];
      if ((ch === '&' || ch === '|') && next === ch) {
        i += 1;
        raw += next;
        masked += next;
      }
      push();
      continue;
    }
    raw += ch;
    masked += ch;
  }
  push();
  return segs;
}

/**
 * 判定一条 shell 命令是不是「暂存整个工作区」。
 * 只认这些形态：`-A` / `-Av` 等含大写 A 的短选项、`--all`、以及裸的 `.` `:/` `*`。
 * **刻意不拦** `git add -u`（只动已跟踪文件）与显式点名 `git add -- <路径>`。
 * @param {unknown} command
 * @returns {{block: boolean, hit?: string}}
 */
export function gitAddVerdictOf(command) {
  if (typeof command !== 'string' || command === '') return { block: false };
  for (const seg of splitShellSegments(command)) {
    const m = /(^|\s)git\s+add(?=\s|$)([\s\S]*)$/.exec(seg.masked);
    if (m === null) continue;
    const start = m.index + m[1].length;
    const args = seg.raw
      .slice(start)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((token) => token.replace(/^["']+|["']+$/g, ''))
      .slice(2);
    const hit = args.find(
      (a) => a === '--all' || GIT_BARE_DANGER.has(a) || /^-[A-Za-z]*A[A-Za-z]*$/.test(a),
    );
    if (hit !== undefined) return { block: true, hit };
  }
  return { block: false };
}

/**
 * 从 `exec.arguments` 里取命令串（只认命令字段，**绝不扫 `description`**）。
 * @returns {{command: string|null, key: string|null}}
 */
function shellCommandOf(argsObj) {
  for (const key of GIT_SHELL_CMD_KEYS) {
    if (!hasOwn(argsObj, key)) continue;
    const v = argsObj[key];
    if (typeof v !== 'string' || v === '') continue;
    return { command: v, key };
  }
  return { command: null, key: null };
}

/**
 * git add 守卫外壳。返回的 `guard(exec)` 可直接交给 `ctx.tools.guard()`；
 * 返回**字符串即拒绝**、返回 `undefined` 放行（宿主语义，`dsh-tools/lib/types/index.js:528`）。
 *
 * @param {object} [opts]
 * @param {string[]} [opts.tools]            要判的工具名，缺省 `GIT_ADD_TOOLS`（测试可注入）
 * @param {'audit'|'deny'} [opts.mode]       缺省 `'deny'`
 * @param {(d:object)=>void} [opts.onDecision] 每一次判定的诊断回调（allow 也回调；只许同步、不许抛）
 * @param {(d:object)=>void} [opts.onWouldDeny] audit 模式下命中的回调
 * @param {(msg:string)=>void} [opts.logger]
 */
export function createGitAddGuard(opts = {}) {
  const toolNames = Array.isArray(opts.tools) && opts.tools.length > 0
    ? opts.tools.filter((t) => typeof t === 'string' && t.trim() !== '').map((t) => t.trim().toLowerCase())
    : GIT_ADD_TOOLS.slice();
  const onDecision = typeof opts.onDecision === 'function' ? opts.onDecision : null;
  const onWouldDeny = typeof opts.onWouldDeny === 'function' ? opts.onWouldDeny : null;
  const logger = opts.logger;

  let mode = opts.mode ?? 'deny';
  if (!GIT_ADD_MODES.includes(mode)) throw new Error(`createGitAddGuard: mode 只能是 ${GIT_ADD_MODES.join('|')}`);

  const stats = {
    calls: 0,
    skipped: 0,
    allowed: 0,
    wouldDeny: 0,
    denied: 0,
    unreadable: 0,
    byTool: {},
    lastHit: null,
  };

  /**
   * 纯判定（无副作用）。fail-open 的三种情形都显式标 `unreadable`，便于体检时区分
   * 「真的放行」与「读不懂所以放行」。
   * @param {unknown} exec
   * @returns {{action:'allow'|'deny', skipped?:string, tool?:string, hit?:string,
   *            command?:string, unreadable?:boolean}}
   */
  function decide(exec) {
    if (!isPlainObject(exec)) return { action: 'allow', skipped: 'exec 不是普通对象（fail-open）', unreadable: true };
    const tool = typeof exec.name === 'string' ? exec.name.trim().toLowerCase() : '';
    if (!toolNames.includes(tool)) return { action: 'allow', skipped: '非 shell 工具（白名单放行）', tool };
    if (!hasOwn(exec, 'arguments')) return { action: 'allow', skipped: 'exec 没有 arguments（fail-open）', tool, unreadable: true };
    const argsObj = exec.arguments;
    if (!isPlainObject(argsObj)) return { action: 'allow', skipped: 'arguments 不是普通对象（fail-open）', tool, unreadable: true };
    const { command } = shellCommandOf(argsObj);
    if (command === null) return { action: 'allow', skipped: '参数里没有命令串（fail-open）', tool, unreadable: true };
    const v = gitAddVerdictOf(command);
    if (!v.block) return { action: 'allow', tool };
    return { action: 'deny', tool, hit: v.hit, command: command.length > 200 ? `${command.slice(0, 199)}…` : command };
  }

  /**
   * 宿主 guard 本体：字符串 = 拒，undefined = 放。
   * 判定与记账**永不抛**（守卫抛异常会打断宿主工具管线）。
   * `onDecision` 在**记账之后**发，调用方才能读到这一次的计数。
   */
  function guard(exec) {
    stats.calls += 1;
    let d;
    try {
      d = decide(exec);
    } catch (error) {
      d = { action: 'allow', skipped: `判定内部异常（fail-open）：${error instanceof Error ? error.message : String(error)}`, unreadable: true };
    }
    if (d.unreadable === true) stats.unreadable += 1;
    const emit = () => {
      if (onDecision === null) return;
      try {
        onDecision(d);
      } catch (error) {
        logger?.(`onDecision 回调失败：${error instanceof Error ? error.message : String(error)}`);
      }
    };
    if (d.action === 'allow') {
      stats.allowed += 1;
      if (d.skipped !== undefined) stats.skipped += 1;
      emit();
      return undefined;
    }
    stats.byTool[d.tool] = (stats.byTool[d.tool] ?? 0) + 1;
    // ⚠ lastHit **只留 tool/hit**，不留命令原文：stats 会被 describe() 整块落盘，
    //   命令里可能有路径/凭据，长期留档不该带它（要原文的走 onDecision 的 d.command）。
    stats.lastHit = { tool: d.tool, hit: d.hit };
    if (mode === 'audit') {
      stats.wouldDeny += 1;
      emit();
      try {
        onWouldDeny?.(d);
      } catch (error) {
        logger?.(`audit 回调失败：${error instanceof Error ? error.message : String(error)}`);
      }
      return undefined;
    }
    stats.denied += 1;
    emit();
    return GIT_BLOCK_MESSAGE(d.hit);
  }

  /**
   * 注册到 `ctx.tools.guard`。宿主返回的 disposer **原样**返回（HMR/卸载靠它回收）。
   * seam 不在就**抛**——装不上必须显形，不许静默降级（旧 Claude 桥接的教训）。
   * @param {object} tools `ctx.tools`（或测试里的假件）
   */
  function install(tools) {
    if (tools === undefined || tools === null || typeof tools.guard !== 'function') {
      throw new Error('installGitAddGuard: ctx.tools.guard 不可用（宿主 seam 漂移？）');
    }
    return tools.guard(guard);
  }

  /** 翻面：先 audit 跑一轮真活，再 setMode('deny') */
  function setMode(next) {
    if (!GIT_ADD_MODES.includes(next)) throw new Error(`setMode: 只能是 ${GIT_ADD_MODES.join('|')}`);
    mode = next;
    return mode;
  }

  /**
   * 诊断行（`guard.log` 可直接逐行 append）：回答「装没装、判不判、拦了几次、几次读不懂」。
   * 不含任何命令原文 ⇒ 可以放心长期落盘。
   */
  function describe() {
    return {
      event: 'native-guard',
      guard: 'git-add',
      version: 1,
      tools: toolNames.slice(),
      mode,
      stats: { ...stats, byTool: { ...stats.byTool }, lastHit: stats.lastHit === null ? null : { tool: stats.lastHit.tool, hit: stats.lastHit.hit } },
    };
  }

  return {
    guard,
    decide,
    install,
    setMode,
    describe,
    stats,
    tools: toolNames,
    get mode() {
      return mode;
    },
  };
}

/** 拒因（逐字进模型可见的 `Error: …`；与旧 hook 的文案同源，避免迁移后模型看到两套说法） */
export const GIT_BLOCK_MESSAGE = (hit) => [
  '⛔ 本工作区禁用「暂存整个工作区」的 git 命令：命中 `' + hit + '`。',
  '原因：本工作区会同时有别的会话在写，`git add -A` / `git add .` 会卷走对方未提交的改动（已实测卷走 10 个文件）。',
  '改用**显式点名**：`git add -- <路径1> <路径2>`；收尾请用 `node 工具\\收尾.cjs`（它只认点名路径）。',
].join('\n');
