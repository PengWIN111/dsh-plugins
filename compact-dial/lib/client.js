window.__ModuleLoader__.load({
  id: `h-dsh-compact-dial`,
  factory: require => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: `Module` })

    const { jsx, jsxs } = require(`react/jsx-runtime`)
    const primitives = require(`@deepseek-ai/dsh-client-ui-primitives/client`)

    const zh = {
      title: `压缩旋钮`,
      description: `给指定模型设置上下文压缩阈值，并控制自动压缩、保留最近原文和摘要模型。`,
      threshold: `触发阈值（tokens）`,
      thresholdHint: `上下文达到这个 token 数时自动压缩；插件会按所选模型的窗口换算成原生比例。`,
      invalidThreshold: `请填正整数。`,
      models: `适配模型（可多选）`,
      modelsHint: `按 API 分组；勾选的模型使用上面的阈值，不勾选的保持原生默认。同一模型在不同 API 下各自独立。`,
      selectedCount: `已选 {count} 个`,
      modelsLoading: `正在加载模型列表…`,
      modelsFailed: `模型列表读取失败，请稍后重试。`,
      modelsEmpty: `没有可选模型。`,
      auto: `自动压缩`,
      autoHint: `关闭后不再自动压缩，只保留手动 /compact。`,
      retain: `压缩后原样保留最近对话`,
      retainHint: `开启后最近一段消息不被摘要改写，而是原文留在检查点后面。`,
      summary: `摘要模型`,
      summaryHint: `写摘要用的模型；默认跟随当前会话。选项带 API 名称，同名模型可按 API 区分。`,
      follow: `跟随当前会话`,
      status: `上次保存后的生效预览`,
      statusEmpty: `保存后这里会显示模型窗口和实际触发点。`,
      statusError: `未生效：{message}`,
      statusOk: `{model}：窗口 {window}，实际约 {trigger} tokens 触发（比例 {ratio}）。`,
      presets: `已写入预设：{list}`,
      overridden: `已覆盖`,
      reset: `恢复默认`,
      readOnly: `本部署的设置为只读。`,
      unavailable: `该插件当前未加载，暂时无法配置。`,
      save: `保存`,
      saving: `保存中…`,
      saveFailed: `本部署没有接受这些值，已保留供你修改。`,
      restoreNative: `恢复 DSH 原生默认`,
      restoreNativeHint: `停用插件前先点这里恢复，等显示已恢复后再停用；否则已写入的自定义压缩设置仍会生效。`,
      restoring: `正在恢复…`,
      restoreDone: `已恢复：已清空适配模型，预设回到原生压缩默认；现在可以停用插件。`,
      restorePending: `已保存，但预览还没刷新成原生状态；稍等几秒再看，仍是旧值就再点一次。`,
      restoreFailed: `恢复失败，请重试。`,
      behavior: `压缩行为`,
      statusMeta: `窗口 {window} · 比例 {ratio}`,
      statusBadge: `约 {trigger} 触发`,
    }
    const en = {
      title: `Compaction Dial`,
      description: `Set the context-compaction threshold for selected models, and control automatic compaction, recent-tail retention and the summarization model.`,
      threshold: `Trigger threshold (tokens)`,
      thresholdHint: `Compact when the context reaches this token count; converted to the native ratio for each selected model window.`,
      invalidThreshold: `Enter a positive integer.`,
      models: `Models (multi-select)`,
      modelsHint: `Grouped by API. Checked models use the threshold above; unchecked models keep the native default. The same model under different APIs is independent.`,
      selectedCount: `{count} selected`,
      modelsLoading: `Loading models…`,
      modelsFailed: `Could not load the model list; try again later.`,
      modelsEmpty: `No models available.`,
      auto: `Automatic compaction`,
      autoHint: `When off, only the manual /compact command remains.`,
      retain: `Keep the most recent messages verbatim`,
      retainHint: `When on, the newest messages stay raw after the checkpoint instead of being rewritten into the summary.`,
      summary: `Summarization model`,
      summaryHint: `The model that writes summaries; defaults to the current conversation model. Options are prefixed with the API name so identical models on different APIs stay distinguishable.`,
      follow: `Follow current session`,
      status: `Last saved result`,
      statusEmpty: `Save once to see each model window and the effective trigger here.`,
      statusError: `Not applied: {message}`,
      statusOk: `{model}: window {window}, triggers at about {trigger} tokens (ratio {ratio}).`,
      presets: `Written to presets: {list}`,
      overridden: `Overridden`,
      reset: `Reset to default`,
      readOnly: `This deployment stores settings read-only.`,
      unavailable: `This plugin is not loaded, so it cannot be configured right now.`,
      save: `Save`,
      saving: `Saving…`,
      saveFailed: `The deployment did not accept these values; they were left for you to correct.`,
      restoreNative: `Restore DSH defaults`,
      restoreNativeHint: `Click here to restore before disabling the plugin; wait until it reports restored, or the written custom compaction settings will remain active.`,
      restoring: `Restoring…`,
      restoreDone: `Restored: model selection is cleared and presets are back to native compaction defaults. You can now disable the plugin.`,
      restorePending: `Saved, but the preview has not refreshed to native state yet; wait a few seconds, and click again if old values remain.`,
      restoreFailed: `Restore failed; try again.`,
      behavior: `Compaction behavior`,
      statusMeta: `window {window} · ratio {ratio}`,
      statusBadge: `≈ {trigger} to trigger`,
    }

    function formLabels(t) {
      return { unavailable: t(`unavailable`), readOnly: t(`readOnly`), saveFailed: t(`saveFailed`), save: t(`save`), saving: t(`saving`) }
    }

    /** Number field with an inclusive range; out-of-range drafts block saving. */
    function settingsNumberRangeField(field, min, max) {
      return {
        field,
        format: value => (typeof value === `number` ? String(value) : ``),
        parse: (text) => {
          const trimmed = text.trim()
          if (trimmed === ``) return { kind: `clear` }
          const parsed = Number(trimmed)
          return Number.isFinite(parsed) && parsed >= min && parsed <= max ? { kind: `set`, value: parsed } : undefined
        },
      }
    }

    function parseModels(text) {
      try {
        const raw = JSON.parse(text || `[]`)
        return Array.isArray(raw) ? raw.filter(item => item && typeof item.provider === `string` && typeof item.model === `string`) : []
      } catch {
        return []
      }
    }

    function parseRoute(text) {
      try {
        const raw = JSON.parse(text || `null`)
        return raw && typeof raw.provider === `string` && typeof raw.model === `string` ? raw : null
      } catch {
        return null
      }
    }

    class Controller {
      constructor(ctx, scope) {
        this.ctx = ctx
        this.disposed = false
        this.catalog = { status: `loading`, groups: [], error: null }
        this.status = { models: [], presets: [], errors: [], updatedAt: null }
        this.restoring = false
        this.resetNotice = null
        this.form = new primitives.SettingsFormModel(scope, [
          settingsNumberRangeField(`thresholdTokens`, 1, 10000000),
          primitives.settingsTextField(`modelsText`),
          primitives.settingsTextField(`autoText`),
          primitives.settingsTextField(`retainTailText`),
          primitives.settingsTextField(`summaryRouteText`),
        ])
        this.store = this.form.bind(() => this.projection())
        void this.loadCatalog()
        void this.refreshStatus()
        this.timer = setInterval(() => { void this.refreshStatus() }, 2000)
        this.timer.unref?.()
      }

      async loadCatalog() {
        try {
          const response = await this.ctx.remote.models.catalog()
          if (!response.ok) throw new Error(response.error?.message ?? `catalog failed`)
          if (this.disposed) return
          this.catalog = { status: `ready`, groups: response.value.groups ?? [], error: null }
        } catch (error) {
          if (this.disposed) return
          this.catalog = { status: `error`, groups: [], error: error instanceof Error ? error.message : String(error) }
        }
        this.store.set(this.projection())
      }

      async refreshStatus() {
        try {
          const response = await fetch(`/plugins/h-dsh-compact-dial/status`, {
            cache: `no-store`,
            headers: { accept: `application/json` },
          })
          if (!response.ok) throw new Error(`status ${response.status}`)
          const data = await response.json()
          if (this.disposed) return
          this.status = {
            models: Array.isArray(data?.models) ? data.models : [],
            presets: Array.isArray(data?.presets) ? data.presets : [],
            errors: Array.isArray(data?.errors) ? data.errors : [],
            updatedAt: typeof data?.updatedAt === `string` ? data.updatedAt : null,
          }
        } catch {}
        this.store.set(this.projection())
      }

      selectedModels() {
        return parseModels(this.form.field(`modelsText`).text)
      }

      toggleModel(provider, model, next) {
        const current = this.selectedModels()
        const exists = current.some(item => item.provider === provider && item.model === model)
        const nextList = next
          ? (exists ? current : [...current, { provider, model }])
          : current.filter(item => !(item.provider === provider && item.model === model))
        this.form.actions().edit(`modelsText`, JSON.stringify(nextList))
      }

      setSummary(value) {
        this.form.actions().edit(`summaryRouteText`, value === `` ? `` : JSON.stringify(JSON.parse(value)))
      }

      isNativeDraft() {
        const field = name => this.form.field(name).text
        return field(`modelsText`) === `[]` && field(`thresholdTokens`) === `400000`
          && field(`autoText`) === `true` && field(`retainTailText`) === `false`
          && field(`summaryRouteText`) === ``
      }

      async restoreDefaults() {
        if (this.restoring) return
        this.restoring = true
        this.resetNotice = null
        this.store.set(this.projection())
        try {
          const actions = this.form.actions()
          actions.edit(`thresholdTokens`, `400000`)
          actions.edit(`modelsText`, `[]`)
          actions.edit(`autoText`, `true`)
          actions.edit(`retainTailText`, `false`)
          actions.edit(`summaryRouteText`, ``)
          const accepted = await actions.save()
          if (accepted === false) throw new Error(`save rejected`)
          let applied = false
          for (let attempt = 0; attempt < 10; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 400))
            if (this.disposed) return
            await this.refreshStatus()
            if (this.status.models.length === 0 && this.status.errors.length === 0) { applied = true; break }
          }
          this.resetNotice = applied ? `done` : `pending`
        } catch {
          this.resetNotice = `failed`
        } finally {
          this.restoring = false
          if (!this.disposed) this.store.set(this.projection())
        }
      }

      summaryValue() {
        const route = parseRoute(this.form.field(`summaryRouteText`).text)
        return route === null ? `` : JSON.stringify({ provider: route.provider, model: route.model })
      }

      projection() {
        const selected = this.selectedModels()
        const selectedKeys = new Set(selected.map(item => `${item.provider}\u0000${item.model}`))
        const groups = (this.catalog.status === `ready` ? this.catalog.groups : []).map((group) => {
          const apiName = typeof group.name === `string` && group.name.trim() !== `` ? group.name.trim() : group.id
          const models = (group.models ?? []).map((model) => {
            const modelName = typeof model.name === `string` && model.name.trim() !== `` ? model.name.trim() : model.id
            return {
              key: `${group.id}\u0000${model.id}`,
              provider: group.id,
              model: model.id,
              name: modelName,
              modelId: model.id,
              checked: selectedKeys.has(`${group.id}\u0000${model.id}`),
            }
          })
          return { id: group.id, name: apiName, models, checkedCount: models.filter(model => model.checked).length }
        })
        const summaryOptions = groups.flatMap(group => group.models.map(model => ({
          key: model.key,
          provider: model.provider,
          model: model.model,
          label: `${group.name} · ${model.name}${model.name !== model.modelId ? ` (${model.modelId})` : ``}`,
        })))
        const summaryValue = this.summaryValue()
        if (summaryValue !== `` && !summaryOptions.some(option => JSON.stringify({ provider: option.provider, model: option.model }) === summaryValue)) {
          const route = parseRoute(this.form.field(`summaryRouteText`).text)
          summaryOptions.push({ key: `${route.provider}\u0000${route.model}`, provider: route.provider, model: route.model, label: `${route.provider} · ${route.model}` })
        }
        return {
          ...this.form.shell(),
          thresholdTokens: this.form.field(`thresholdTokens`),
          groups,
          selectedCount: selected.length,
          catalogStatus: this.catalog.status,
          catalogError: this.catalog.error,
          autoChecked: this.form.field(`autoText`).text !== `false`,
          retainChecked: this.form.field(`retainTailText`).text !== `false`,
          summaryValue,
          summaryOptions,
          status: this.status,
          restoring: this.restoring,
          resetNotice: this.isNativeDraft() ? this.resetNotice : null,
        }
      }

      inject() {
        return {
          hooks: { card: this.store },
          ...this.form.actions(),
          toggleModel: (provider, model, next) => this.toggleModel(provider, model, next),
          setSummary: value => this.setSummary(value),
          restoreDefaults: () => this.restoreDefaults(),
          refreshStatus: () => this.refreshStatus(),
        }
      }

      dispose() {
        this.disposed = true
        clearInterval(this.timer)
        this.form.dispose()
      }
    }

    const formatNumber = value => (typeof value === `number` ? value.toLocaleString(`en-US`) : String(value ?? ``))
    const fieldStyle = { display: `flex`, flexDirection: `column`, gap: 4 }
    const pageStyle = { display: `flex`, flexDirection: `column`, gap: 12 }
    const panelStyle = {
      display: `flex`,
      flexDirection: `column`,
      gap: 10,
      padding: `14px`,
      border: `0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))`,
      borderRadius: 12,
      background: `var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.04))`,
    }
    const panelTitleStyle = { margin: 0, fontSize: 11, fontWeight: 600, letterSpacing: `0.04em`, opacity: 0.58 }
    const hintStyle = { margin: 0, fontSize: 12, opacity: 0.68, lineHeight: 1.5 }
    const headingStyle = { fontSize: 13, fontWeight: 600 }
    const countStyle = { fontSize: 11, opacity: 0.6, fontVariantNumeric: `tabular-nums` }
    const restoreButtonStyle = disabled => ({
      display: `inline-flex`,
      alignItems: `center`,
      gap: 6,
      height: 30,
      padding: `0 12px`,
      border: `0.5px solid var(--dsw-alias-border-l4, rgba(128,128,128,0.4))`,
      borderRadius: 999,
      background: `var(--dsw-alias-bg-layer-1, transparent)`,
      color: `inherit`,
      font: `inherit`,
      fontSize: 12.5,
      fontWeight: 500,
      cursor: disabled ? `not-allowed` : `pointer`,
      opacity: disabled ? 0.55 : 1,
    })
    const optionGridStyle = {
      display: `grid`,
      gridTemplateColumns: `repeat(auto-fit, minmax(250px, 1fr))`,
      gap: 8,
    }
    const optionTileStyle = checked => ({
      display: `flex`,
      alignItems: `flex-start`,
      gap: 10,
      padding: `10px 12px`,
      borderRadius: 10,
      border: `0.5px solid var(--dsw-alias-border-l4, rgba(128,128,128,0.4))`,
      background: checked ? `var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.10))` : `var(--dsw-alias-bg-layer-1, transparent)`,
      cursor: `pointer`,
      minWidth: 0,
    })
    const optionTextStyle = { display: `flex`, flexDirection: `column`, gap: 3, minWidth: 0 }
    const modelGridStyle = {
      display: `grid`,
      gridTemplateColumns: `repeat(auto-fit, minmax(230px, 1fr))`,
      gap: 8,
    }
    const apiCardStyle = {
      display: `flex`,
      flexDirection: `column`,
      gap: 4,
      minWidth: 0,
      padding: `10px 12px 8px`,
      border: `0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))`,
      borderRadius: 10,
      background: `var(--dsw-alias-bg-layer-1, transparent)`,
    }
    const apiHeadStyle = { display: `flex`, alignItems: `baseline`, gap: 6, flexWrap: `wrap`, minWidth: 0 }
    const apiNameStyle = { fontSize: 13, fontWeight: 600 }
    const apiIdStyle = { fontSize: 11, fontFamily: `var(--ds-font-family-code, ui-monospace, monospace)`, opacity: 0.5, wordBreak: `break-all` }
    const apiCountStyle = { marginLeft: `auto`, fontSize: 11, opacity: 0.6, fontVariantNumeric: `tabular-nums` }
    const modelRowStyle = checked => ({
      display: `flex`,
      alignItems: `flex-start`,
      gap: 8,
      padding: `6px 8px`,
      margin: `0 -8px`,
      borderRadius: 7,
      cursor: `pointer`,
      minWidth: 0,
      background: checked ? `var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.10))` : `transparent`,
    })
    const modelTextStyle = { display: `flex`, flexDirection: `column`, gap: 1, minWidth: 0, lineHeight: 1.35 }
    const modelNameStyle = checked => ({ fontSize: 13, fontWeight: checked ? 600 : 400, overflowWrap: `anywhere` })
    const modelIdStyle = { fontSize: 11, fontFamily: `var(--ds-font-family-code, ui-monospace, monospace)`, opacity: 0.55, overflowWrap: `anywhere` }
    const selectStyle = {
      width: `100%`,
      maxWidth: 460,
      height: 36,
      padding: `0 10px`,
      border: `0.5px solid var(--dsw-alias-border-l4, rgba(128,128,128,0.4))`,
      borderRadius: 8,
      background: `var(--dsw-alias-bg-layer-1, transparent)`,
      color: `inherit`,
      font: `inherit`,
      fontSize: 13,
    }
    const statusListStyle = {
      display: `grid`,
      gridTemplateColumns: `repeat(auto-fit, minmax(300px, 1fr))`,
      gap: 6,
    }
    const statusItemStyle = {
      display: `flex`,
      alignItems: `center`,
      justifyContent: `space-between`,
      gap: 10,
      padding: `8px 10px`,
      border: `0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))`,
      borderRadius: 8,
      background: `var(--dsw-alias-bg-layer-1, transparent)`,
      minWidth: 0,
    }
    const statusBodyStyle = { display: `flex`, flexDirection: `column`, gap: 2, minWidth: 0 }
    const statusModelStyle = { fontSize: 12, fontFamily: `var(--ds-font-family-code, ui-monospace, monospace)`, opacity: 0.75, overflowWrap: `anywhere`, minWidth: 0 }
    const statusMetaStyle = { margin: 0, fontSize: 11, opacity: 0.55, fontVariantNumeric: `tabular-nums` }
    const statusBadgeStyle = {
      flex: `none`,
      padding: `2px 8px`,
      borderRadius: 999,
      background: `var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.12))`,
      fontSize: 11,
      fontWeight: 600,
      fontVariantNumeric: `tabular-nums`,
      whiteSpace: `nowrap`,
    }
    const emptyBoxStyle = {
      margin: 0,
      padding: `10px 12px`,
      border: `0.5px dashed var(--dsw-alias-border-l2, rgba(128,128,128,0.25))`,
      borderRadius: 8,
      fontSize: 12,
      opacity: 0.62,
    }
    const restoreBarStyle = {
      display: `flex`,
      flexDirection: `column`,
      alignItems: `flex-start`,
      gap: 6,
      padding: `10px 12px`,
      border: `0.5px dashed var(--dsw-alias-border-l4, rgba(128,128,128,0.4))`,
      borderRadius: 10,
    }

    function CompactionCard(props) {
      const { t, edit, toggleModel, setSummary, restoreDefaults } = props
      const state = props.useCard(snapshot => snapshot)
      if (props.view === `summary`) return t(`description`)
      const disabled = !state.writable || state.saving
      const resetDisabled = disabled || state.restoring
      const status = state.status
      return jsx(primitives.SettingsForm, {
        flushStart: true,
        labels: formLabels(t),
        state,
        onSave: props.save,
        onDiscard: props.discard,
        children: jsxs(`div`, { style: pageStyle, children: [
          jsxs(`section`, { style: panelStyle, children: [
            jsx(primitives.SettingsValueField, {
              id: `plugin-config-compaction-threshold`,
              label: t(`threshold`),
              hint: t(`thresholdHint`),
              numeric: true,
              disabled,
              ...state.thresholdTokens,
              overriddenLabel: t(`overridden`),
              resetLabel: t(`reset`),
              invalidLabel: t(`invalidThreshold`),
              onEdit: text => edit(`thresholdTokens`, text),
              onReset: () => props.resetField(`thresholdTokens`),
            }),
            jsxs(`div`, { style: fieldStyle, children: [
              jsxs(`div`, { style: { display: `flex`, alignItems: `baseline`, justifyContent: `space-between`, gap: 8 }, children: [
                jsx(`div`, { style: headingStyle, children: t(`models`) }),
                jsx(`span`, { style: countStyle, children: t(`selectedCount`, { count: state.selectedCount }) }),
              ] }),
              jsx(`p`, { style: hintStyle, children: t(`modelsHint`) }),
              state.catalogStatus === `loading` ? jsx(`p`, { style: hintStyle, children: t(`modelsLoading`) }) : null,
              state.catalogStatus === `error` ? jsx(`p`, { role: `status`, style: hintStyle, children: t(`modelsFailed`) }) : null,
              state.catalogStatus === `ready` && state.groups.length === 0
                ? jsx(`p`, { style: hintStyle, children: t(`modelsEmpty`) })
                : null,
              state.groups.length === 0 ? null : jsx(`div`, { style: modelGridStyle, children: state.groups.map(group => jsxs(`div`, { style: apiCardStyle, children: [
                jsxs(`div`, { style: apiHeadStyle, children: [
                  jsx(`span`, { style: apiNameStyle, children: group.name }),
                  group.name !== group.id ? jsx(`span`, { style: apiIdStyle, children: group.id }) : null,
                  jsx(`span`, { style: apiCountStyle, children: `${group.checkedCount}/${group.models.length}` }),
                ] }),
                ...group.models.map(model => jsxs(`label`, { style: modelRowStyle(model.checked), children: [
                  jsx(`input`, {
                    type: `checkbox`,
                    checked: model.checked,
                    disabled,
                    style: { margin: `2px 0 0`, flex: `none` },
                    onChange: event => toggleModel(model.provider, model.model, event.target.checked),
                  }),
                  jsxs(`span`, { style: modelTextStyle, children: [
                    jsx(`span`, { style: modelNameStyle(model.checked), children: model.name }),
                    model.name !== model.modelId ? jsx(`span`, { style: modelIdStyle, children: model.modelId }) : null,
                  ] }),
                ] }, model.key)),
              ] }, group.id)) }),
            ] }),
          ] }),
          jsxs(`section`, { style: panelStyle, children: [
            jsx(`p`, { style: panelTitleStyle, children: t(`behavior`) }),
            jsxs(`div`, { style: optionGridStyle, children: [
              jsxs(`label`, { style: optionTileStyle(state.autoChecked), children: [
                jsx(`input`, {
                  type: `checkbox`,
                  checked: state.autoChecked,
                  disabled,
                  style: { margin: `2px 0 0`, flex: `none` },
                  onChange: event => edit(`autoText`, event.target.checked ? `true` : `false`),
                }),
                jsxs(`span`, { style: optionTextStyle, children: [
                  jsx(`span`, { style: headingStyle, children: t(`auto`) }),
                  jsx(`span`, { style: hintStyle, children: t(`autoHint`) }),
                ] }),
              ] }),
              jsxs(`label`, { style: optionTileStyle(state.retainChecked), children: [
                jsx(`input`, {
                  type: `checkbox`,
                  checked: state.retainChecked,
                  disabled,
                  style: { margin: `2px 0 0`, flex: `none` },
                  onChange: event => edit(`retainTailText`, event.target.checked ? `true` : `false`),
                }),
                jsxs(`span`, { style: optionTextStyle, children: [
                  jsx(`span`, { style: headingStyle, children: t(`retain`) }),
                  jsx(`span`, { style: hintStyle, children: t(`retainHint`) }),
                ] }),
              ] }),
            ] }),
            jsxs(`div`, { style: fieldStyle, children: [
              jsx(`div`, { style: headingStyle, children: t(`summary`) }),
              jsx(`p`, { style: hintStyle, children: t(`summaryHint`) }),
              jsxs(`select`, {
                style: selectStyle,
                value: state.summaryValue,
                disabled,
                onChange: event => setSummary(event.target.value),
                children: [
                  jsx(`option`, { value: ``, children: t(`follow`) }),
                  ...state.summaryOptions.map(option => jsx(`option`, {
                    value: JSON.stringify({ provider: option.provider, model: option.model }),
                    children: option.label,
                  }, option.key)),
                ],
              }),
            ] }),
          ] }),
          jsxs(`section`, { style: panelStyle, children: [
            jsx(`div`, { style: headingStyle, children: t(`status`) }),
            status.errors.length > 0
              ? status.errors.map((message, index) => jsx(`p`, {
                  key: `error-${index}`,
                  role: `alert`,
                  style: { margin: 0, fontSize: 12, color: `var(--dsw-alias-state-error-primary)` },
                  children: message,
                }))
              : null,
            status.models.length === 0 && status.errors.length === 0
              ? jsx(`p`, { style: emptyBoxStyle, children: t(`statusEmpty`) })
              : status.models.length > 0 ? jsx(`div`, { style: statusListStyle, children: status.models.map((item, index) => (
                  item.status === `ok`
                    ? jsxs(`div`, { style: statusItemStyle, children: [
                        jsxs(`div`, { style: statusBodyStyle, children: [
                          jsx(`span`, { style: statusModelStyle, children: `${item.provider}/${item.model}` }),
                          jsx(`span`, { style: statusMetaStyle, children: t(`statusMeta`, { window: formatNumber(item.contextWindow), ratio: Number(item.thresholdRatio).toFixed(4) }) }),
                        ] }),
                        jsx(`span`, { style: statusBadgeStyle, children: t(`statusBadge`, { trigger: formatNumber(item.effectiveTriggerTokens) }) }),
                      ] }, `model-${index}`)
                    : jsx(`p`, { style: { margin: 0, fontSize: 12, color: `var(--dsw-alias-state-error-primary)` }, children: t(`statusError`, { message: item.message ?? `` }) }, `model-${index}`)
                )) }) : null,
            status.presets.length > 0 && status.models.length > 0
              ? jsx(`p`, { style: hintStyle, children: t(`presets`, { list: status.presets.join(`、`) }) })
              : null,
          ] }),
          jsxs(`div`, { style: restoreBarStyle, children: [
            jsxs(`button`, {
              type: `button`,
              disabled: resetDisabled,
              onClick: () => { void restoreDefaults() },
              style: restoreButtonStyle(resetDisabled),
              children: [
                jsx(`span`, { style: { fontSize: 14, lineHeight: 1 }, children: `↺` }),
                state.restoring ? t(`restoring`) : t(`restoreNative`),
              ],
            }),
            jsx(`p`, { style: hintStyle, children: t(`restoreNativeHint`) }),
            state.resetNotice === `done` ? jsx(`p`, { role: `status`, style: hintStyle, children: t(`restoreDone`) }) : null,
            state.resetNotice === `pending` ? jsx(`p`, { role: `status`, style: hintStyle, children: t(`restorePending`) }) : null,
            state.resetNotice === `failed` ? jsx(`p`, { role: `alert`, style: { margin: 0, fontSize: 12, color: `var(--dsw-alias-state-error-primary)` }, children: t(`restoreFailed`) }) : null,
          ] }),
        ] }),
      })
    }
    const NS = `settings.compactionSettings`
    const NAMESPACE = `h-dsh-compact-dial`
    const inject = [`slots`, `locale`, `configForms`, `remote`, `remote:models`]

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), `compaction-settings: dictionaries`)
      const controller = new Controller(ctx, ctx.configForms.get(NAMESPACE))
      ctx.effect(() => () => controller.dispose(), `compaction-settings: form subscription`)
      const register = name => ctx.configForms.whileServed([NAMESPACE], () =>
        ctx.slots.inject(name, () => ctx.slots.register({
          name,
          id: `compaction-settings`,
          order: 55,
          label: () => t(`title`),
          locale: NS,
          inject: () => controller.inject(),
        }, CompactionCard)))
      ctx.effect(() => register(`settings.section`), `compaction-settings: settings section`)
      ctx.effect(() => register(`plugins.item`), `compaction-settings: plugins item`)
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
