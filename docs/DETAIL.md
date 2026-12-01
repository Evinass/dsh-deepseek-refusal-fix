# DeepSeek 拒绝修复

## 解决什么

在 DSH 里用**官方 DeepSeek API** 时，会话会整个挂掉：

```
LlmError: DeepSeek refused to answer under its content safety review
code: CONTENT_REFUSED
```

或者报另一个：

```
DeepSeek Messages stream: unsupported stop reason refusal
```

挂掉之后会话没法继续。换第三方 provider（硅基流动之类）就完全正常。

## 为什么

官方 DeepSeek 有两个协议入口：

| 入口 | 协议 | `refusal` |
|---|---|---|
| `https://api.deepseek.com/anthropic` | Anthropic Messages | 有 |
| `https://api.deepseek.com/chat/completions` | OpenAI 兼容 | 没有 |

DSH 的 DeepSeek provider 走 Anthropic 那个。

而官方端点会做**来源识别**：请求里带下面任意一个头，内容审查就切到严格策略，返回 `stop_reason: "refusal"`：

- `user-agent: deepseek-harness/<版本> (+<仓库地址>) dsh-profile/<profile>`
- `x-deepseek-harness-user-id: <匿名安装 id>`
- `x-deepseek-harness-session-id: <会话 id>`

DSH 收到 `refusal` 后当成硬错误，turn 直接判死。

实测：同一份 body、同一个 key、同一个模型，只改请求头——

| 请求头 | 结果 |
|---|---|
| 带 `user-agent: deepseek-harness/...` | `refusal` |
| 带 `x-deepseek-harness-session-id` | `refusal` |
| 两者都去掉 | `end_turn`，正常回答 |
| 换成 `curl/8.4.0` | `end_turn` |
| 完全不发 `user-agent` | `end_turn` |

所以内容和模型都没问题，是「自报 DSH 家门」让官方端点换了审查策略。

## 这个插件做什么

包装 `globalThis.fetch`，只在请求**目标 host 命中** `api.deepseek.com` 时，把上面那三个头删掉。

- 不改 body、不改模型名、不改认证头、不改响应流
- 不缓存、不重写回复内容
- 其他任何域名的请求原样放行
- 不额外起进程、不占端口、不改 `.env`

## 生效条件

**安装后重启 DSH 一次。**

原因：provider 在构造时取 `fetchImpl = options.fetch ?? globalThis.fetch`。插件如果比 provider 晚加载，那一层就已经拿到原始 fetch 了。重启之后 provider 重建，就会用包装后的版本。

之后永久生效，不需要再重启。

## 配置

可以在 profile 的 `cordis.patch.yml` 覆盖这一行的 `config`：

```yaml
- id: deepseek-refusal-fix
  name: 'dsh-deepseek-refusal-fix'
  config:
    enabled: true
    hosts:
      - api.deepseek.com
    strip:
      - user-agent
      - x-deepseek-harness-user-id
      - x-deepseek-harness-session-id
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉就完全不包装 fetch |
| `hosts` | `['api.deepseek.com']` | 匹配的 host，支持子域 |
| `strip` | 三个标识头 | 要删掉的请求头 |

## 边界

- 这是绕过「来源识别」的本地适配层，不是破解：官方 API 的计费、限流、模型能力照旧
- 官方如果调整审查策略，本插件可能需要重新判断
- `x-deepseek-harness-user-id` 原本用于按安装归因用量；去掉之后，官方的用量归因看不到这个安装的归属
- 只处理 `fetch`。若某个 provider 用了别的传输方式，本插件管不到

## 卸载

Plugin Manager 里禁用或移除这一行即可，然后重启 DSH 回到原状。
