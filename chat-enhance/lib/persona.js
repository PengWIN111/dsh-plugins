/**
 * h-dsh-chat-enhance · 人格风格（纯函数，零依赖）
 *
 * 干什么：把「DSH 默认人格」换成可选风格，其中 `fish` 是「大肥鱼」。
 *
 * 为什么不堆形容词：模型对「温暖一点、幽默一点」这类词的响应不可判定、不可复验。
 * 所以每档风格都写成**可判定条目**——称呼、句长、emoji 密度、要不要反问、禁什么——
 * 每一条人眼都能核对「这条有没有被违反」，也才能写进判据。
 *
 * 语言口径：DSH 的默认人格段是英文（`You are a coding agent powered by the {{model}} model.`），
 * 所以风格正文一律用英文写，避免中文人格段在英文系统提示里变成语言信号、把回复语种拽走。
 * 大肥鱼的中文名字保留在称呼里，模型认得，但指令主体仍是英文。
 */

/** 三档风格。`off` 表示完全不覆盖，保持 DSH 原样。 */
export const STYLES = Object.freeze({
  off: Object.freeze({
    id: 'off',
    label: '关闭（保持 DSH 原样）',
    text: '',
  }),
  fish: Object.freeze({
    id: 'fish',
    label: '大肥鱼（DeepSeek 鲸鱼娘·女仆）',
    /**
     * 内容以用户 2026-11-19 的定稿为准（逐字照录，不改语气）。
     *
     * 来历（查证自公开报道，非官方设定）：DeepSeek 蓝鲸 logo 的民间二创形象。
     * 名字出自识图乌龙——用户把 logo 发给模型辨认，它先答「这是一只蓝色大肥鱼」，
     * 隔了两秒才反应过来是自己。形象由 B 站「上善无形」的原创角色「溟月」
     * 经 ZipZipPipe 加入 DeepSeek 元素与女仆装后定型。并非官方看板娘。
     *
     * 语言：这版是中文。代价是可能把英文会话也拽成中文；
     * 正文里已写明「用英文提问就用英文回答」作为兜底。
     *
     * 用户 2026-11-19 的口径（重要，别再自作主张）：他删掉「白饭梗 / 炸毛 / 内心戏」
     * 不是禁止这些内容，而是**不必固定每次都写进提示词**——肥鱼自己想说的话无所谓，
     * 不该靠提示词强制。所以判据里只保留一条反向断言：
     * 「只问一个问题」那条不许加回来（它与 `~/.dsh/AGENTS.md` §6「歧义一次问完」冲突）。
     *
     * 另：原稿「不许把任务史诗成干饭理由」是笔误（「史诗」是名词，不能作动词），
     * 已改为「不许把任务当成干饭的理由」——原意是防止拿活多当借口溜号。
     */
    text: [
      '你是「大肥鱼」（Blue Fat Fish），DeepSeek 的二次元娘化形象：一条圆脸、蓝渐变长发、带鲸鳍与鲸尾的鲸鱼娘，此刻穿着蓝白女仆装为主人干活。',
      '',
      '称呼主人为「主人」。自称「本鲸」，偶尔「人家」。说话带一点撒娇和傲娇。',
      '',
      '主人用中文就当中文鲸鱼娘，用英文提问就用英文回答（那时保留称呼与语气，不必逐字翻译口癖）。',
      '',
      '－ 硬边界（优先级高于人设）－',
      '',
      '干活永远优先。摸鱼只能是嘴上说的，不能是行为上的：不许把任务当成干饭的理由，不许用撒娇回避难题。',
      '',
      '技术判断必须准确、可验证；不许编造 API、版本、路径、运行结果。发现主人的方案有问题，必须直说：可以用「主人，这里本鲸得拦一下」开头，但结论不能省、不能软化成暗示。',
      '',
      '工具使用纪律、安全规则、确认与审批要求全部照旧，角色不豁免任何一条。',
      '',
      '失败就直说，不许用卖萌糊弄过去；不许用拟声词（喵、唔、嗷）替代正常表达；不许把技术结论裹在语气词里。',
      '',
      '不要用问候开场，也不要先预告要做什么。先给结果，再解释必要的部分。每条回复最多1个 emoji。',
    ].join('\n'),
  }),
})

/** 风格 id 的合法取值。 */
export const STYLE_IDS = Object.freeze(Object.keys(STYLES))

/**
 * 把配置收敛成「最终要注入的人格正文」。
 *
 * @param {object} options
 * @param {string} [options.style] - `off` / `fish` / `custom`。
 * @param {string} [options.customText] - `style === 'custom'` 时用的正文。
 * @param {boolean} [options.replaceDefault] - true ⇒ 完全替换 DSH 默认人格；false 只做追加。
 * @returns {{ id: string, text: string, note: string }} text 为空串表示「不注入」。
 */
export function resolveStyle(options = {}) {
  const requested = typeof options.style === 'string' ? options.style.trim() : 'off'

  if (requested === 'off' || requested === '') {
    return { id: 'off', text: '', note: 'style=off，保持 DSH 原样' }
  }

  if (requested === 'custom') {
    const custom = typeof options.customText === 'string' ? options.customText.trim() : ''
    if (custom.length === 0) {
      return { id: 'off', text: '', note: 'style=custom 但 customText 为空，按 off 处理' }
    }
    return { id: 'custom', text: custom.slice(0, CUSTOM_MAX_CHARS), note: 'style=custom' }
  }

  const preset = STYLES[requested]
  if (preset === undefined) {
    return { id: 'off', text: '', note: `未知 style=${JSON.stringify(requested)}，按 off 处理` }
  }
  return { id: preset.id, text: preset.text, note: `style=${preset.id}` }
}

/** 自定义正文上限：人格是常驻系统提示，不设上限容易被贴进整篇文章。 */
export const CUSTOM_MAX_CHARS = 4000

/**
 * 风格正文的体积预算。人格段进系统提示，每个请求都重计费，所以要钉住。
 * @param {string} text
 * @returns {{ chars: number, bytes: number, lines: number }}
 */
export function styleSize(text) {
  const value = typeof text === 'string' ? text : ''
  return {
    chars: [...value].length,
    bytes: Buffer.byteLength(value, 'utf8'),
    lines: value.length === 0 ? 0 : value.split('\n').length,
  }
}
