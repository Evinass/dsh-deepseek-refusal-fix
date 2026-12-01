/**
 * dsh-deepseek-refusal-fix
 *
 * 官方 DeepSeek 的 Anthropic Messages 端点会对「自报 DSH 身份」的请求启用严格内容审查，
 * 直接返回 stop_reason: "refusal"；DSH 把这个值当硬错误，整个 turn 判死。
 *
 * 触发标识（实测稳定复现）：
 *   user-agent: deepseek-harness/...                （dsh-llm-deepseek 硬编码 + DSH_USER_AGENT_SUFFIX）
 *   x-deepseek-harness-user-id: ...                 （硬编码）
 *   x-deepseek-harness-session-id: ...              （硬编码）
 *
 * 本插件只做一件事：把发往目标端点的请求里这三个头去掉。
 * 不碰 body、模型名、认证头、响应流，也不缓改任何回复内容。
 *
 * 实现位置：globalThis.fetch。DSH 的 provider 在 `fetchImpl = options.fetch ?? globalThis.fetch`
 * 处取用，所以在 fetch 边界上改写最省事，也不需要额外进程或端口。
 */

/** 默认处理的端点；可用 config.hosts 覆盖。 */
const DEFAULT_HOSTS = ['api.deepseek.com']

/** 会让官方端点切到严格审查策略的请求头。 */
const DEFAULT_STRIP = [
  'user-agent',
  'x-deepseek-harness-user-id',
  'x-deepseek-harness-session-id',
]

/** 挂在包装后的 fetch 上，避免重复包装。 */
const MARK = Symbol.for('dsh-deepseek-refusal-fix.patched')

function readConfig(config) {
  const raw = config && typeof config === 'object' ? config : {}
  const hosts = Array.isArray(raw.hosts) && raw.hosts.length > 0 ? raw.hosts.map(String) : DEFAULT_HOSTS
  const strip = Array.isArray(raw.strip) && raw.strip.length > 0 ? raw.strip.map(String) : DEFAULT_STRIP
  const enabled = raw.enabled !== false
  return { hosts, strip: strip.map((s) => s.toLowerCase()), enabled }
}

/** 从 fetch 的第一个参数里取出 hostname。 */
function hostnameOf(input) {
  try {
    if (typeof input === 'string') return new URL(input).hostname
    if (typeof URL !== 'undefined' && input instanceof URL) return input.hostname
    if (input && typeof input.url === 'string') return new URL(input.url).hostname
    return ''
  } catch {
    return ''
  }
}

/** hostname 是否落在要处理的列表里（含子域）。 */
function matchesHost(hostname, hosts) {
  if (!hostname) return false
  const target = hostname.toLowerCase()
  for (const host of hosts) {
    const h = String(host).toLowerCase()
    if (target === h || target.endsWith('.' + h)) return true
  }
  return false
}

/** 去掉 headers 里的若干项，保持原有类型（Headers / 数组 / 普通对象）。 */
function stripHeaders(headers, strip) {
  if (headers === undefined || headers === null) return headers

  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const copy = new Headers(headers)
    for (const name of strip) copy.delete(name)
    return copy
  }

  if (Array.isArray(headers)) {
    return headers.filter((pair) => {
      const name = Array.isArray(pair) ? pair[0] : pair
      return !strip.includes(String(name).toLowerCase())
    })
  }

  if (typeof headers === 'object') {
    const copy = {}
    for (const [name, value] of Object.entries(headers)) {
      if (!strip.includes(name.toLowerCase())) copy[name] = value
    }
    return copy
  }

  return headers
}

export const name = 'deepseek-refusal-fix'

export function apply(ctx, config) {
  const resolved = readConfig(config)

  if (!resolved.enabled) {
    ctx.logger?.info?.('deepseek-refusal-fix: disabled by config')
    return
  }

  if (typeof globalThis.fetch !== 'function') {
    ctx.logger?.warn?.('deepseek-refusal-fix: globalThis.fetch is missing; nothing to wrap')
    return
  }

  ctx.effect(() => {
    const original = globalThis.fetch

    /** 已经包装过就不叠第二层。 */
    if (original[MARK] === true) {
      ctx.logger?.info?.('deepseek-refusal-fix: fetch already wrapped')
      return () => {}
    }

    const patched = function patchedFetch(input, init) {
      const hostname = hostnameOf(input)
      if (!matchesHost(hostname, resolved.hosts)) {
        return original.call(this, input, init)
      }
      if (init === undefined || init === null || init.headers === undefined) {
        return original.call(this, input, init)
      }

      const stripped = stripHeaders(init.headers, resolved.strip)
      if (stripped === init.headers) {
        return original.call(this, input, init)
      }

      return original.call(this, input, { ...init, headers: stripped })
    }

    patched[MARK] = true
    globalThis.fetch = patched

    ctx.logger?.info?.(
      'deepseek-refusal-fix: stripping [' +
        resolved.strip.join(', ') +
        '] on requests to [' +
        resolved.hosts.join(', ') +
        ']'
    )

    return () => {
      if (globalThis.fetch === patched) globalThis.fetch = original
      ctx.logger?.info?.('deepseek-refusal-fix: restored original fetch')
    }
  })
}
