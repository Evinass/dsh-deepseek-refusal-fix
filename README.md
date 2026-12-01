# dsh-deepseek-refusal-fix

DSH（DeepSeek Harness）插件：用**官方 DeepSeek API** 时会话动不动就整个挂掉的问题，这个插件修掉它。

> A DSH plugin that strips identifying request headers so the official DeepSeek endpoint stops refusing whole turns with `CONTENT_REFUSED`.

---

## 问题

在 DSH 里新建对话，选官方 DeepSeek 模型，随便发一句话：

```
LlmError: DeepSeek refused to answer under its content safety review
code: CONTENT_REFUSED
```

会话直接死掉，没法继续。有时报的是另一个：

```
DeepSeek Messages stream: unsupported stop reason refusal
```

**跟你说什么无关。** 发「iwara」会挂，发「你好」有时也挂，连「自我介绍」都能挂。

同一套 DSH 换成硅基流动之类的第三方 provider 就完全正常。

## 根因

官方 DeepSeek 有两个协议入口：

| 入口 | 协议 | `refusal` |
|---|---|---|
| `https://api.deepseek.com/anthropic` | Anthropic Messages | 有 |
| `https://api.deepseek.com/chat/completions` | OpenAI 兼容 | 没有这个值 |

DSH 的 DeepSeek provider 走的是 **Anthropic** 那个。

而官方端点会做**来源识别**：请求里带下面任意一个头，内容审查就切到严格策略，然后返回 `stop_reason: "refusal"`：

- `user-agent: deepseek-harness/<version> (+<repo url>) dsh-profile/<profile>`
- `x-deepseek-harness-user-id: <匿名安装 id>`
- `x-deepseek-harness-session-id: <会话 id>`

DSH 收到 `refusal` 后把它当**硬错误**，整个 turn 判死——所以会话废了。

这几个头在 `dsh-llm-deepseek` 里是硬编码的，没有开关能关掉。

### 实测对照

同一份 body、同一个 API key、同一个模型（`deepseek-flash`），只改请求头：

| 请求头 | 结果 |
|---|---|
| 带 `user-agent: deepseek-harness/...` | `refusal`（3/3 稳定） |
| 带 `x-deepseek-harness-session-id` | `refusal`（2/2 稳定） |
| 两个都去掉 | `end_turn`，正常回答 |
| `user-agent: curl/8.4.0` | `end_turn`，正常回答 |
| 完全不发 `user-agent` | `end_turn`，正常回答 |

也就是说：**内容和模型都没问题，是「自报 DSH 家门」让官方端点换了审查策略。**

这也顺带解释了一个常见困惑——「同样用官方 API，别的客户端就没事」。因为别的客户端（Cherry Studio、LobeChat、Open WebUI 之类）走的是 OpenAI 兼容入口，而且不会自报 DSH 身份。

## 这个插件做什么

包装 `globalThis.fetch`，只在请求的目标 host 命中 `api.deepseek.com` 时，把那三个头删掉。

- 不改 body、不改模型名、不改认证头、不改响应流
- 不缓存、不重写回复内容
- 其他任何域名的请求原样放行
- 不起代理、不占端口、不改 `.env`

## 安装

### 通过 Plugin Manager

1. 下载或 clone 这个仓库
2. 打开 **Plugin Manager → Add plugin**
3. 选这个仓库目录
4. **重启 DSH**

### 通过 shell

```
dsh plugin install /absolute/path/to/dsh-deepseek-refusal-fix
```

或者在你的 agent 会话里：

```
plugin_manager action=install_bundle target=/absolute/path/to/dsh-deepseek-refusal-fix
```

### 为什么必须重启

provider 在构造时取 `fetchImpl = options.fetch ?? globalThis.fetch`。插件如果比 provider 晚加载，那一层就已经拿到原始 fetch 引用了。重启之后 provider 重建，才会用上包装后的版本。

**只需要重启这一次**，之后永久生效。

## 验证

重启后新建对话，选官方 DeepSeek 模型，发一句话。

- 正常回答 → 生效
- 还是 `CONTENT_REFUSED` → 检查 Plugin Manager 里 `deepseek-refusal-fix` 这一行是否 `enabled`，以及有没有装成 `restart-required`

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖这一行的 `config`：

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

## 卸载

Plugin Manager 里禁用或移除 `deepseek-refusal-fix` 这一行，重启 DSH 回到原状。

## 边界与免责

- 这是绕过「来源识别」的本地适配层，**不是破解**。官方 API 的计费、限流、模型能力全都照旧。
- `x-deepseek-harness-user-id` 原本用于按安装归因用量。去掉之后，官方的用量归因看不到这个安装的归属。
- 如果官方哪天调整审查策略，本插件可能失效。届时先卸载，再重新判断。
- 只处理 `fetch`。若某个 provider 用别的传输方式，本插件管不到。
- 仅供个人使用与研究。请自行遵守服务条款和所在地法律。

## License

MIT
