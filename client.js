/**
 * dsh-workbuddy-pill — 浏览器半身。
 *
 * 在输入框右侧（模型选择器旁）挂一枚积分胶囊：
 *   ● 示例账号 · 剩余 2052.00      [优先]
 * 点开是账号面板：列出该部署（大陆版/海外版）下所有已登录 WorkBuddy 账号的
 * 剩余积分，点某个账号的「优先调用」即把它排到请求的第一位（其余账号仍作为
 * 故障/限流时的自动回退）；点「恢复自动」回到插件原本的顺序。
 *
 * 数据全部来自同源的 /workbuddy-pill/* 宿主路由；本插件不接触任何令牌。
 * 手写 ModuleLoader 包，除 shell 自带的 react / react-dom 外零依赖。
 */
window.__ModuleLoader__.load({
  id: 'dsh-workbuddy-pill',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    let createPortal = null
    try {
      const reactDom = require('react-dom')
      if (typeof reactDom?.createPortal === 'function') createPortal = reactDom.createPortal
    } catch { createPortal = null }

    const API = '/workbuddy-pill'
    const WB_PREFIX = '@huai_xin/dsh-workbuddy/'
    const TTL_MS = 60_000


    const isZh = () => {
      try {
        const lang = String(navigator?.language ?? 'zh-CN')
        return lang.toLowerCase().startsWith('zh')
      } catch { return true }
    }
    const L = isZh()
    const S = {
      loading: L ? '积分读取中…' : 'Loading credits…',
      left: L ? '剩余' : 'left',
      usedToday: L ? '今日已用' : 'used today',
      prefer: L ? '优先调用' : 'Use first',
      preferred: L ? '优先中' : 'Preferred',
      auto: L ? '恢复自动' : 'Auto',
      lastGood: L ? '当前' : 'Current',
      refresh: L ? '刷新积分' : 'Refresh credits',
      refreshing: L ? '刷新中…' : 'Refreshing…',
      noData: L ? '暂无积分数据' : 'No credit data',
      degraded: L ? '胶囊服务未就绪（请检查 WorkBuddy 插件）' : 'Pill service unavailable',
      accounts: L ? 'WorkBuddy 账号' : 'WorkBuddy accounts',
      saved: L ? '已切换，下一次请求生效' : 'Switched — applies to the next request',
      saveFailed: L ? '保存失败' : 'Save failed',
      readonly: L ? '该账号余额读取失败' : 'Balance unavailable',
      hint: L ? '选中的账号优先承担请求；用完/限流/失效时其余账号自动接手' : 'The preferred account answers first; others take over on quota/rate/credential failure',
    }

    const CSS = `
.wbp-pill { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,138,150,.28));
  background: var(--dsw-alias-bg-module-platform, rgba(128,138,150,.06));
  color: var(--dsw-alias-label-primary, #e6e8eb); font: inherit; font-size: 12px; line-height: 1; cursor: pointer;
  white-space: nowrap; max-width: 320px; transition: background .15s, border-color .15s; }
.wbp-pill:hover { border-color: #12bfa0; background: rgba(18,191,160,.08); }
.wbp-pill:focus-visible { outline: 2px solid #12bfa0; outline-offset: 1px; }
.wbp-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #12bfa0; }
.wbp-dot-bad { background: #e5484d; }
.wbp-dot-muted { background: #8a8f98; }
.wbp-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; max-width: 110px; }
.wbp-num { font-variant-numeric: tabular-nums; color: #0da88c; font-weight: 600; }
.wbp-num-bad { color: #e5484d; }
.wbp-sep { color: var(--dsw-alias-label-secondary, #9aa1ab); }
.wbp-tag { font-size: 10.5px; line-height: 16px; padding: 0 6px; border-radius: 6px; background: rgba(18,191,160,.15); color: #0da88c; }
.wbp-muted { color: var(--dsw-alias-label-secondary, #9aa1ab); }
.wbp-pop { position: fixed; z-index: 2147483000; width: 300px; max-width: calc(100vw - 16px); padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,138,150,.28)); border-radius: 12px;
  background: var(--dsw-alias-bg-base, #1c1e22); color: var(--dsw-alias-label-primary, #e6e8eb);
  box-shadow: 0 8px 28px rgba(0,0,0,.32); font-size: 12.5px; line-height: 1.5; box-sizing: border-box; }
.wbp-pop-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 6px; font-weight: 600; }
.wbp-pop-head button { font: inherit; font-size: 11px; font-weight: 500; padding: 3px 8px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128,138,150,.2)); background: transparent; color: var(--dsw-alias-label-secondary, #9aa1ab); }
.wbp-pop-head button:hover:not(:disabled) { border-color: #12bfa0; color: #0da88c; }
.wbp-pop-head button:disabled { opacity: .5; cursor: default; }
.wbp-row { display: flex; align-items: center; gap: 8px; padding: 7px 0; }
.wbp-row + .wbp-row { border-top: 1px solid var(--dsw-alias-border-l2, rgba(128,138,150,.16)); }
.wbp-row-name { min-width: 0; flex: 1 1 auto; display: flex; align-items: center; gap: 6px; overflow: hidden; }
.wbp-row-name span.n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.wbp-row-credits { flex: none; font-variant-numeric: tabular-nums; font-weight: 600; color: #0da88c; }
.wbp-row-btn { flex: none; font: inherit; font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,138,150,.28)); background: transparent; color: var(--dsw-alias-label-primary, #e6e8eb); white-space: nowrap; }
.wbp-row-btn:hover:not(:disabled) { border-color: #12bfa0; color: #0da88c; }
.wbp-row-btn.on { background: rgba(18,191,160,.15); border-color: transparent; color: #0da88c; cursor: default; }
.wbp-note { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--dsw-alias-border-l2, rgba(128,138,150,.16));
  font-size: 11.5px; color: var(--dsw-alias-label-secondary, #9aa1ab); }
.wbp-msg { margin-top: 4px; font-size: 11.5px; color: #0da88c; }
.wbp-msg-bad { color: #e5484d; }
`

    async function api(path, options) {
      const response = await fetch(`${API}${path}`, {
        headers: { accept: 'application/json', ...(options?.body === undefined ? {} : { 'content-type': 'application/json' }) },
        cache: 'no-store',
        ...options,
      })
      let json = {}
      try { json = await response.json() } catch { json = {} }
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
      return json
    }

    const fmt = (value) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      return String(Math.round(value * 100) / 100)
    }

    /** 当前请求实际会先用的账号：偏好优先，其次 adapter 的 lastGood，最后第一个已登录账号。 */
    const effectiveId = (region) => {
      if (!region || !Array.isArray(region.accounts) || region.accounts.length === 0) return undefined
      if (region.order && region.accounts.some((a) => a.id === region.order)) return region.order
      if (region.lastUsed && region.accounts.some((a) => a.id === region.lastUsed)) return region.lastUsed
      return region.accounts[0].id
    }

    function Pill({ region, regionId, onChanged }) {
      const [open, setOpen] = useState(false)
      const [busy, setBusy] = useState('')
      const [msg, setMsg] = useState(null)
      const [pos, setPos] = useState({ left: 8, bottom: 8 })
      const anchorRef = useRef(null)

      const effective = effectiveId(region)
      const effRow = region.accounts.find((a) => a.id === effective)
      const preferred = region.order && region.accounts.some((a) => a.id === region.order)
      const total = effRow?.credits?.ok === true ? effRow.credits.total : null

      const place = () => {
        const el = anchorRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const width = Math.min(300, window.innerWidth - 16)
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
        const bottom = Math.max(8, window.innerHeight - rect.top + 8)
        setPos({ left, bottom, width })
      }

      useEffect(() => {
        if (!open) return undefined
        place()
        const onDown = (event) => {
          if (anchorRef.current && anchorRef.current.contains(event.target)) return
          if (event.target?.closest?.('.wbp-pop')) return
          setOpen(false)
        }
        const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey)
        window.addEventListener('resize', place)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey)
          window.removeEventListener('resize', place)
        }
      }, [open])

      useEffect(() => {
        if (!msg) return undefined
        const timer = setTimeout(() => setMsg(null), 3500)
        return () => clearTimeout(timer)
      }, [msg])

      const choose = async (accountId) => {
        setBusy(accountId || 'auto')
        setMsg(null)
        try {
          const res = await api('/prefer', { method: 'POST', body: JSON.stringify({ region: regionId, account: accountId || 'auto' }) })
          if (res?.ok === false) throw new Error(res.reason ?? S.saveFailed)
          setMsg({ ok: true, text: S.saved })
          onChanged?.(res?.state)
        } catch (error) {
          setMsg({ ok: false, text: `${S.saveFailed}: ${error?.message ?? error}` })
        } finally {
          setBusy('')
        }
      }

      const refresh = async () => {
        setBusy('refresh')
        setMsg(null)
        try {
          const res = await api('/refresh', { method: 'POST', body: '{}' })
          onChanged?.(res)
        } catch (error) {
          setMsg({ ok: false, text: String(error?.message ?? error) })
        } finally {
          setBusy('')
        }
      }

      const dotClass = total !== null ? (total > 0 ? 'wbp-dot' : 'wbp-dot-bad') : 'wbp-dot-muted'

      const popover = open ? h('div', {
        className: 'wbp-pop',
        style: { left: pos.left, bottom: pos.bottom, width: pos.width ?? 300 },
        role: 'dialog',
        'aria-label': S.accounts,
        onMouseDown: (e) => e.stopPropagation(),
      },
        h('div', { className: 'wbp-pop-head' },
          h('span', null, `${S.accounts} · ${region.label ?? regionId}`),
          h('button', { type: 'button', onClick: refresh, disabled: busy === 'refresh' }, busy === 'refresh' ? S.refreshing : `⟳ ${S.refresh}`)),
        region.accounts.map((acc) => {
          const isPref = region.order === acc.id
          const isEffective = acc.id === effective
          const okCredits = acc.credits?.ok === true
          const isLastGood = region.lastUsed === acc.id
          return h('div', { key: acc.id, className: 'wbp-row' },
            h('span', { className: 'wbp-row-name' },
              h('span', { className: `wbp-dot ${okCredits && acc.credits.total > 0 ? '' : 'wbp-dot-muted'}` }),
              h('span', { className: 'n', title: acc.nickname || acc.id }, acc.nickname || acc.id),
              isEffective && !isPref ? h('span', { className: 'wbp-tag' }, isLastGood ? S.lastGood : (L ? '默认' : 'Default')) : null,
            ),
            h('span', { className: `wbp-row-credits${okCredits ? '' : ' wbp-num-bad'}`, title: okCredits ? S.left : (acc.credits?.reason ?? S.readonly) },
              okCredits ? fmt(acc.credits.total) : S.readonly),
            h('button', {
              type: 'button',
              className: `wbp-row-btn${isPref ? ' on' : ''}`,
              disabled: isPref || busy !== '',
              onClick: () => { if (!isPref) void choose(acc.id) },
            }, isPref ? S.preferred : (busy === acc.id ? '…' : S.prefer)))
        }),
        h('div', { className: 'wbp-note' },
          S.hint,
          region.order ? h('div', null, h('button', {
            type: 'button',
            className: 'wbp-row-btn',
            style: { marginTop: '6px' },
            disabled: busy !== '',
            onClick: () => void choose('auto'),
          }, busy === 'auto' ? '…' : S.auto)) : null,
        ),
        msg ? h('div', { className: `wbp-msg${msg.ok ? '' : ' wbp-msg-bad'}` }, msg.text) : null,
      ) : null

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('button', {
          ref: anchorRef,
          type: 'button',
          className: 'wbp-pill',
          title: `${region.label ?? regionId} · ${effRow?.nickname ?? ''} · ${S.left} ${total !== null ? fmt(total) : '—'}`,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          onClick: () => setOpen((v) => !v),
        },
          h('span', { className: dotClass }),
          h('span', { className: 'wbp-name' }, effRow?.nickname || effRow?.id || '—'),
          h('span', { className: 'wbp-sep' }, '·'),
          h('span', { className: 'wbp-muted' }, S.left),
          h('span', { className: `wbp-num${total !== null && total > 0 ? '' : ' wbp-num-bad'}` }, total !== null ? fmt(total) : '—'),
          preferred ? h('span', { className: 'wbp-tag' }, S.preferred) : null,
        ),
        popover && createPortal ? createPortal(popover, document.body) : popover,
      )
    }

    function WorkbuddyPill({ useProjection }) {
      const [state, setState] = useState(null)
      const [error, setError] = useState('')
      const [watched, setWatched] = useState(undefined)
      const lastFetch = useRef(0)
      const alive = useRef(true)

      let projected
      try { projected = typeof useProjection === 'function' ? useProjection('modelSelection') : undefined } catch { projected = undefined }
      const projectedProvider = projected?.next?.provider ?? projected?.lastUsed?.provider ?? undefined
      const provider = typeof projectedProvider === 'string' ? projectedProvider : watched

      // 兜底：替换型模型选择器不写 data-provider-id 时投影仍可用；原生选择器则读 DOM。
      useEffect(() => {
        if (typeof document === 'undefined') return undefined
        const tick = () => {
          const nodes = document.querySelectorAll('span[data-provider-id]')
          let seen
          for (const node of nodes) {
            const id = node.getAttribute('data-provider-id')
            if (typeof id === 'string' && id.length > 0) seen = id
          }
          setWatched((prev) => (prev === seen ? prev : seen))
        }
        tick()
        const timer = setInterval(tick, 2000)
        return () => clearInterval(timer)
      }, [])

      const mounted = typeof provider === 'string' && provider.startsWith(WB_PREFIX)

      const load = async (force) => {
        if (!alive.current) return
        if (!force && Date.now() - lastFetch.current < 20_000) return
        lastFetch.current = Date.now()
        try {
          const next = await api('/state', { method: 'GET' })
          if (!alive.current) return
          setState(next)
          setError(next?.ok === true ? '' : (next?.reason || S.degraded))
        } catch (e) {
          if (alive.current) setError(String(e?.message ?? e))
        }
      }

      useEffect(() => {
        alive.current = true
        if (mounted) void load(true)
        const timer = setInterval(() => { if (mounted) void load(true) }, TTL_MS)
        return () => { alive.current = false; clearInterval(timer) }
      }, [mounted])

      if (!mounted) return null
      const regionId = provider.slice(WB_PREFIX.length)
      const region = state?.regions?.[regionId]
      if (region === undefined || !Array.isArray(region.accounts) || region.accounts.length === 0) {
        if (error || state?.degraded) {
          return h('span', { className: 'wbp-pill', title: error || S.degraded, style: { cursor: 'default', opacity: .7 } },
            h('span', { className: 'wbp-dot wbp-dot-muted' }), h('span', { className: 'wbp-muted' }, S.noData))
        }
        return null
      }
      return h(Pill, { region, regionId, onChanged: (next) => { if (next?.ok === true) { setState(next); lastFetch.current = Date.now() } else { void load(true) } } })
    }

      return {
      inject: ['slots'],
      apply(ctx) {
        try {
          ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
            name: 'conversation.input.right',
            id: 'workbuddy-pill',
            order: 5,
          }, (props) => h(WorkbuddyPill, props)))
        } catch (failure) {
          try { console.warn('[workbuddy-pill] register failed', failure) } catch { /* ignore */ }
        }
      },
    }
  },
})
