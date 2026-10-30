// h-dsh-font-theme —— host 半身（②-A：服务下发的 index head）。
//
// v1（2026-09-22）：只推一行默认字体栈。
// v2（2026-09-22）：推**三行**，把「首帧不闪」与「下拉即切」同时做到：
//   ① style 行  = 默认栈（无 JS / 没存过选择时的基线，仍首帧生效）
//   ② global 行 = 字体目录（client 半身在设置页渲染下拉时读它；官方契约：
//                 "Assign a JSON-serializable value to a globalThis property, ahead of later script rows"）
//   ③ script 行（placement: 'head'，**同步、先于首帧**）= 读 localStorage 里存过的选择，
//                 立刻再嵌一份 <style> 覆盖 ①。⇒ 刷新后不会先闪默认字体再跳。
//                 没存过选择时它什么都不做（零成本）。
//
// 为什么用 localStorage：第三方插件的设置**不能**写 Host settings 命名空间（白名单 ⇒ settings-not-exposed），
// 社区同类做法一律 localStorage；代价是「每个浏览器各自记住」——对本插件反而是对的：
// 同一份服务发给所有客户端，Mac 上选苹方/更纱、Windows 上选鸿蒙，互不干扰。

import { CATALOG, DEFAULT_CODE, DEFAULT_UI, stackFor } from './catalog.js'

export const name = 'h-dsh-font-theme'
export const inject = []

/** localStorage 键（client 半身与 head 引导脚本必须用同一个）。 */
export const STORAGE_KEY = 'h-dsh-font-theme:choice'
/** 运行时覆盖用的 <style> 元素 id（head 脚本与 client 半身共用，避免叠加多份）。 */
export const STYLE_ID = 'h-dsh-font-theme-choice'

/** 生成 `:root{… !important}` 覆盖文本。 */
export function styleText(uiStack, codeStack) {
  return `:root{--dsw-font-family:${uiStack} !important;--ds-font-family-code:${codeStack} !important;}`
}

const DEFAULT_STYLE = styleText(stackFor('ui', DEFAULT_UI), stackFor('code', DEFAULT_CODE))

/**
 * head 引导脚本：同步读存过的选择并覆盖默认栈。
 * 全文不出现 `</script`（否则会提前闭合标签）；异常一律吞掉（隐私模式 / 存储被禁时保持默认）。
 */
const BOOT_SCRIPT = `(() => {try{
var raw=localStorage.getItem(${JSON.stringify(STORAGE_KEY)});
if(raw===null)return;var choice=JSON.parse(raw);if(!choice)return;
var cat=globalThis.__h_dsh_font_theme__;if(!cat)return;
var pick=function(kind,id){var list=cat[kind]||[];for(var i=0;i<list.length;i++)if(list[i].id===id)return list[i].stack;return null;};
var ui=pick('ui',choice.ui)||cat.defaults.ui_stack,code=pick('code',choice.code)||cat.defaults.code_stack;
var el=document.getElementById(${JSON.stringify(STYLE_ID)});
if(!el){el=document.createElement('style');el.id=${JSON.stringify(STYLE_ID)};document.head.appendChild(el);}
el.textContent=':root{--dsw-font-family:'+ui+' !important;--ds-font-family-code:'+code+' !important;}';
}catch(e){}})()`

/** 目录 + 默认栈（给 head 脚本兜底用的平铺值；client 半身只读 CATALOG 本身）。 */
function catalogPayload() {
  return {
    ...CATALOG,
    defaults: {
      ui: DEFAULT_UI,
      code: DEFAULT_CODE,
      ui_stack: stackFor('ui', DEFAULT_UI),
      code_stack: stackFor('code', DEFAULT_CODE),
    },
  }
}

export function apply(ctx) {
  ctx.effect(
    () => ctx.on('webserver/index-inject', (table) => {
      table.push({ kind: 'style', text: DEFAULT_STYLE })
      table.push({ kind: 'global', name: '__h_dsh_font_theme__', value: catalogPayload() })
      table.push({ kind: 'script', placement: 'head', text: BOOT_SCRIPT })
    }),
    'h-dsh-font-theme: index injection',
  )
}
