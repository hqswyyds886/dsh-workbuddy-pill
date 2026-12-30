/**
 * dsh-workbuddy-pill — 配套 Host 半身。
 *
 * 目标：给 @huai_xin/dsh-workbuddy 补上「分账号积分胶囊 + 主动选号」。
 *
 * 设计红线（避免重蹈凭证被吊销的覆辙）：
 *   1. 不自持任何凭据、不写 credentials.json / accounts-*.json。账号列表与令牌
 *      一律经 @huai_xin/dsh-workbuddy 自己的模块读取（同一模块实例 = 同一个
 *      refreshInFlight 单飞 Map，续期只走插件自己的 refreshRegion，绝不并发刷新）。
 *   2. 余额查询是纯只读：直接带插件当前的 access token 调 get-user-resource，
 *      不调用 freshToken / 不按时间主动续期（不会因为胶囊轮询而增加刷新次数）。
 *      只有上游回 401/403 时才请插件的 refreshRegion 单飞续期一次再重试。
 *   3. 选号实现：运行时包装上游 adapter 实例的 accountOrder()，把偏好账号排到
 *      第一位，其余账号保持原顺序作为故障回退。不改 node_modules 文件，升级不丢；
 *      失败了也只是回退到原顺序，不影响插件正常工作。
 *   4. 上游插件缺失/改名时安静降级为 no-op，绝不影响其它插件加载。
 *
 * 路由（经 connection 服务信任栅栏，同源页面可用）：
 *   GET  /workbuddy-pill/state            账号列表 + 各账号余额 + 选号偏好
 *   POST /workbuddy-pill/prefer {region,account}  设置优先账号（'' / "auto" = 自动）
 *   POST /workbuddy-pill/refresh          清缓存并重读余额
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-workbuddy-pill'
export const inject = ['webServer']

const ROUTE_PREFIX = '/workbuddy-pill'
const TARGET_PKG = '@huai_xin/dsh-workbuddy'
const STATE_TTL_MS = 30_000
const USER_RESOURCE_PATH = '/v2/billing/meter/get-user-resource'
const METER_TIMEOUT_MS = 30_000

function dshHome() {
  return typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
}

const PREF_FILE = () => join(dshHome(), 'dsh-workbuddy', 'pill-prefs.json')

function readPrefs() {
  try {
    const parsed = JSON.parse(readFileSync(PREF_FILE(), 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { version: 1, regions: {} }
    return { version: 1, regions: typeof parsed.regions === 'object' && parsed.regions !== null ? parsed.regions : {} }
  } catch {
    return { version: 1, regions: {} }
  }
}

function writePrefs(next) {
  try {
    const dir = join(dshHome(), 'dsh-workbuddy')
    mkdirSync(dir, { recursive: true })
    const staging = join(dir, `.pill-prefs.${process.pid}.tmp`)
    writeFileSync(staging, JSON.stringify({ version: 1, regions: next.regions }, null, 2) + '\n', { mode: 0o600 })
    renameSync(staging, PREF_FILE())
    return true
  } catch {
    return false
  }
}

/** 动态导入上游插件内部模块。失败返回 { error }，调用方安静降级。 */
async function loadUpstream() {
  try {
    const pkgUrl = import.meta.resolve(`${TARGET_PKG}/package.json`)
    const pool = await import(new URL('./src/account/pool.js', pkgUrl).href)
    const auth = await import(new URL('./src/account/auth.js', pkgUrl).href)
    const regionsMod = await import(new URL('./src/core/regions.js', pkgUrl).href)
    return {
      listAccounts: pool.listAccounts,
      accountSlots: pool.accountSlots,
      slotFor: pool.slotFor,
      accountOf: auth.accountOf,
      readMeta: auth.readMeta,
      readToken: auth.readToken,
      refreshRegion: auth.refreshRegion,
      REGIONS: regionsMod.REGIONS,
      REGION_IDS: regionsMod.REGION_IDS,
    }
  } catch (error) {
    return { error: String(error?.message ?? error) }
  }
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  if (res && typeof res.end === 'function') {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(text)
    return
  }
  return new Response(text, { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}

function readBody(req) {
  return new Promise((resolve) => {
    if (req === undefined || req === null) return resolve({})
    let raw = ''
    const done = () => {
      try { resolve(raw.length > 0 ? JSON.parse(raw) : {}) } catch { resolve({}) }
    }
    if (typeof req.on !== 'function') {
      try {
        if (typeof req.body === 'string') return resolve(JSON.parse(req.body))
        if (typeof req.json === 'function') return Promise.resolve(req.json()).then(resolve, () => resolve({}))
      } catch { /* ignore */ }
      return resolve({})
    }
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 64 * 1024) raw = raw.slice(0, 64 * 1024) })
    req.once('end', done)
    req.once('error', () => resolve({}))
  })
}

/* ── 余额解析：与 @huai_xin/dsh-workbuddy src/account/credits.js 同口径，只读 ── */

function preciseNumber(source, key) {
  const precise = source?.[`${key}Precise`]
  if (typeof precise === 'string') {
    const parsed = Number.parseFloat(precise)
    if (Number.isFinite(parsed)) return parsed
  }
  if (typeof precise === 'number' && Number.isFinite(precise)) return precise
  const raw = source?.[key]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
}

function stringField(source, key) {
  const value = source?.[key]
  return typeof value === 'string' ? value : ''
}

function packageActive(entry, now) {
  if (entry?.Status === 3) return false
  const expired = Date.parse(stringField(entry, 'ExpiredTime').replace(' ', 'T'))
  if (Number.isFinite(expired) && now >= expired) return false
  const deductionEnd = typeof entry?.DeductionEndTime === 'number' ? entry.DeductionEndTime : 0
  if (deductionEnd > 0 && now >= deductionEnd) return false
  return true
}

function attributeOf(entry, key) {
  const attributes = entry?.AccountAttributes
  if (!Array.isArray(attributes)) return ''
  for (const attribute of attributes) {
    if (attribute?.Key === key && typeof attribute.Value === 'string') return attribute.Value
    if (attribute?.Key === key && typeof attribute.Value === 'number') return String(attribute.Value)
  }
  return ''
}

const round = (value) => Math.round(value * 100) / 100

function parseCredits(json) {
  const accounts = json?.data?.Response?.Data?.Accounts
  if (!Array.isArray(accounts)) return { ok: false, reason: '余额响应无法解析' }
  const now = Date.now()
  let total = 0
  let daily = 0
  let packages = 0
  for (const entry of accounts) {
    if (typeof entry !== 'object' || entry === null) continue
    if (!packageActive(entry, now)) continue
    const remaining = preciseNumber(entry, 'CycleCapacityRemain') ?? preciseNumber(entry, 'CapacityRemain') ?? 0
    total += remaining
    if (attributeOf(entry, 'grantSource').startsWith('daily')) daily += remaining
    packages += 1
  }
  return { ok: true, total: round(total), daily: round(daily), packages }
}

/** 只读查询一个账号余额：先复用现有 access token；仅 401/403 时请插件单飞续期一次。 */
async function readCredits(ctx, upstream, region, slot) {
  const request = async () => {
    const token = await upstream.readToken(ctx, slot)
    if (typeof token !== 'string' || token === '') return { token: '', status: 0, json: null }
    try {
      const response = await fetch(`${region.endpoint}${USER_RESOURCE_PATH}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Domain': region.apiDomain,
          'X-Product': 'SaaS',
          'X-Product-Code': 'workbuddy',
          'User-Agent': region.userAgent,
        },
        body: '{}',
        signal: AbortSignal.timeout(METER_TIMEOUT_MS),
      })
      let json = null
      try { json = await response.json() } catch { json = null }
      return { token, status: response.status, json }
    } catch (error) {
      return { token, status: 0, json: null, error: String(error?.message ?? error) }
    }
  }
  let result = await request()
  if (result.token === '') return { ok: false, reason: '未登录' }
  if (result.status === 401 || result.status === 403) {
    // 令牌过期：只走插件自己的单飞续期（写回也由插件负责），再重试一次。
    try { await upstream.refreshRegion(ctx, slot, { rotate: true }) } catch { /* 续期失败按下方报错 */ }
    result = await request()
  }
  if (result.status === 0) return { ok: false, reason: result.error ? `网络错误：${result.error}` : '无响应' }
  if (result.status !== 200) return { ok: false, reason: `HTTP ${result.status}` }
  const code = typeof result.json?.code === 'number' ? result.json.code : undefined
  if (code !== 0) return { ok: false, reason: String(result.json?.msg || result.json?.message || `code ${code}`) }
  const credits = parseCredits(result.json)
  if (credits.ok !== true) return credits
  return { ...credits, checkedAt: Date.now() }
}

function adapterFor(llm, provider) {
  try {
    if (llm === undefined || llm === null) return undefined
    const map = llm.adapters
    if (!(map instanceof Map)) return undefined
    const registration = map.get(provider)
    return registration?.adapter
  } catch {
    return undefined
  }
}

export function apply(ctx) {
  const optional = (service) => (typeof ctx.get === 'function' ? ctx.get(service) : undefined)
  let cache = { at: 0, data: undefined }

  /**
   * 运行时选号：包装 adapter.accountOrder()，把偏好账号排在第一位。
   * 其余账号保持插件原顺序，作为额度用尽/限流/失效时的自动回退。
   */
  const ensurePatched = (upstream) => {
    if (upstream === undefined || upstream.error !== undefined) return
    const llm = optional('llm')
    if (llm === undefined) return
    for (const id of upstream.REGION_IDS) {
      const region = upstream.REGIONS[id]
      if (region === undefined) continue
      const adapter = adapterFor(llm, region.provider)
      if (adapter === undefined || adapter.__wbPillPatched === true) continue
      if (typeof adapter.accountOrder !== 'function') continue
      const original = adapter.accountOrder.bind(adapter)
      adapter.accountOrder = () => {
        const list = original()
        if (!Array.isArray(list) || list.length < 2) return list
        const region2 = upstream.REGIONS[id]
        if (region2 === undefined) return list
        const pref = readPrefs().regions[id]
        if (typeof pref !== 'string' || pref === '') return list
        const index = list.findIndex((slot) => upstream.accountOf(slot) === pref)
        if (index <= 0) return list
        return [list[index], ...list.slice(0, index), ...list.slice(index + 1)]
      }
      adapter.__wbPillPatched = true
      ctx.logger?.info?.(`[workbuddy-pill] ${id}: 已挂接选号顺序包装`)
    }
  }

  const queryState = async (upstream) => {
    if (upstream === undefined || upstream.error !== undefined) {
      return { ok: false, degraded: true, reason: upstream?.error ?? 'upstream missing', regions: {}, at: Date.now() }
    }
    ensurePatched(upstream)
    const llm = optional('llm')
    const prefs = readPrefs()
    const out = {}
    for (const id of upstream.REGION_IDS) {
      const region = upstream.REGIONS[id]
      if (region === undefined) continue
      const slots = upstream.accountSlots(region)
      const adapter = adapterFor(llm, region.provider)
      const rows = []
      for (const slot of slots) {
        const accountId = upstream.accountOf(slot)
        let meta
        try { meta = await upstream.readMeta(ctx, slot) } catch { meta = undefined }
        let credits
        try { credits = await readCredits(ctx, upstream, region, slot) } catch (error) {
          credits = { ok: false, reason: String(error?.message ?? error) }
        }
        rows.push({
          id: accountId,
          nickname: typeof meta?.nickname === 'string' && meta.nickname !== '' ? meta.nickname : accountId,
          expiresAt: typeof meta?.expiresAt === 'number' ? meta.expiresAt : 0,
          credits,
        })
      }
      const validPref = rows.some((row) => row.id === prefs.regions[id]) ? prefs.regions[id] : ''
      out[id] = {
        region: id,
        label: region.label,
        provider: region.provider,
        order: validPref,
        lastUsed: typeof adapter?.lastGoodAccount === 'string' ? adapter.lastGoodAccount : '',
        accounts: rows,
      }
    }
    return { ok: true, degraded: false, regions: out, at: Date.now() }
  }

  const handler = async (req, res) => {
    // webServer.register 未声明 auth 时默认 'required'：框架已在进入本 handler 前
    // 完成信任栅栏 + 浏览器会话认证（webserver/authorize），这里无需再次判定。
    const url = new URL(String(req?.url ?? '/'), 'http://localhost')
    const action = url.pathname.slice(ROUTE_PREFIX.length).replace(/\/+$/u, '') || '/'
    const method = String(req?.method ?? 'GET').toUpperCase()
    const upstream = await loadUpstream()

    if (action === '/state' && method === 'GET') {
      if (url.searchParams.get('refresh') === '1' || Date.now() - cache.at > STATE_TTL_MS || cache.data === undefined) {
        try {
          cache = { at: Date.now(), data: await queryState(upstream) }
        } catch (error) {
          ctx.logger?.warn?.(`[workbuddy-pill] 读取余额失败：${String(error?.message ?? error)}`)
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      }
      return sendJson(res, 200, cache.data)
    }

    if (action === '/refresh' && method === 'POST') {
      cache = { at: 0, data: undefined }
      cache = { at: Date.now(), data: await queryState(upstream) }
      return sendJson(res, 200, cache.data)
    }

    if (action === '/prefer' && method === 'POST') {
      const body = await readBody(req)
      const region = String(body?.region ?? 'cn')
      const raw = String(body?.account ?? '')
      const account = raw === 'auto' ? '' : raw
      if (upstream.error !== undefined) return sendJson(res, 200, { ok: false, degraded: true, reason: upstream.error })
      const regionObj = upstream.REGIONS[region]
      if (regionObj === undefined) return sendJson(res, 400, { error: `unknown region: ${region}` })
      const valid = account === '' || upstream.listAccounts(regionObj).some((entry) => entry.id === account)
      if (!valid) return sendJson(res, 400, { error: `unknown account: ${account}` })
      const prefs = readPrefs()
      prefs.regions[region] = account
      const saved = writePrefs(prefs)
      try {
        const adapter = adapterFor(optional('llm'), regionObj.provider)
        if (adapter !== undefined) adapter.lastGoodAccount = undefined
      } catch { /* best effort */ }
      cache = { at: 0, data: undefined }
      return sendJson(res, 200, { ok: saved, region, account, state: await queryState(upstream) })
    }

    return sendJson(res, 404, { error: 'not found' })
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }), 'workbuddy-pill: HTTP routes')

  // 上游 adapter 重载后重新挂接（只做模块解析与内存检查，无网络请求）。
  const timer = setInterval(() => { void loadUpstream().then(ensurePatched, () => {}) }, 30_000)
  timer.unref?.()
  ctx.effect(() => () => clearInterval(timer), 'workbuddy-pill: adapter re-hook timer')
  // 启动/重载后立刻挂接一次，确保重启后第一次请求就按偏好排序（此时上游可能尚未注册完，
  // 失败也无妨，30 秒定时器会兜底重试）。
  setTimeout(() => { void loadUpstream().then(ensurePatched, () => {}) }, 3_000).unref?.()
  ctx.logger?.info?.('[workbuddy-pill] companion host half loaded')
}
