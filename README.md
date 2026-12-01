# dsh-deepseek-refusal-fix

DSH（DeepSeek Harness）插件：绕开 2026-12-01 出现的一次 `CONTENT_REFUSED` 故障。

> **先看这段再决定装不装。**
>
> 这次故障**已经自行消失**。同一天下午起，同样带 DSH 身份的请求，官方端点不再返回 `refusal`。
>
> 这个插件是**保险**，不是必需品。你现在用 DSH + 官方 DeepSeek 发一句话，如果不炸，就不需要装。
>
> 下面的记录是一次已经结束的故障，留着供判断和复现。

---

## 现象

2026-12-01 凌晨，在 DSH 里新建对话、选官方 DeepSeek 模型、发一句话：

```
LlmError: DeepSeek refused to answer under its content safety review
code: CONTENT_REFUSED
```

会话直接死掉，没法继续。有时报的是另一个：

```
DeepSeek Messages stream: unsupported stop reason refusal
```

**跟说什么无关。** 发「iwara」会挂，发「你好」有时也挂，连「自我介绍」都能挂。

同一套 DSH 换成硅基流动之类的第三方 provider 就完全正常。

## 当时的实测

官方 DeepSeek 有两个协议入口：

| 入口 | 协议 | `refusal` |
|---|---|---|
| `https://api.deepseek.com/anthropic` | Anthropic Messages | 有 |
| `https://api.deepseek.com/chat/completions` | OpenAI 兼容 | 没有这个值 |

DSH 的 DeepSeek provider 走的是 **Anthropic** 那个，所以它能收到 `refusal`。

故障期间（2026-12-01 04:00 前后）抓到的真实请求，原样重放：

| 请求头 | 结果 |
|---|---|
| 带 `user-agent: deepseek-harness/...` | `refusal`（3/3） |
| 带 `x-deepseek-harness-session-id` | `refusal`（2/2） |
| 两个都去掉 | `end_turn`，正常回答 |
| `user-agent: curl/8.4.0` | `end_turn`，正常回答 |
| 完全不发 `user-agent` | `end_turn`，正常回答 |

同一份 body、同一个 key、同一个模型（`deepseek-flash`），**只差这些请求头**。

这几个头在 `dsh-llm-deepseek` 里是硬编码的，没有开关能关掉。

### 当时的排除项

故障期间我另外验证过，下面这些**都不是**触发条件：

- 系统提示词内容（拿同一份 27064 字符的 system 重放，带 DSH 身份也不拒）
- `AGENTS.md` 塞在 user message 里
- 工具描述里的敏感措辞（包括含成人内容的工具说明）
- 服务端 `web_search_20250305` 工具
- 模型选择（`deepseek-flash` / `deepseek-v4-pro` 都一样）
- `thinking` 开关

## 这个插件做什么

包装 `globalThis.fetch`，只在请求的目标 host 命中 `api.deepseek.com` 时，把下面三个头删掉：

- `user-agent`
- `x-deepseek-harness-user-id`
- `x-deepseek-harness-session-id`

- 不改 body、不改模型名、不改认证头、不改响应流
- 不缓存、不重写回复内容
- 其他任何域名的请求原样放行
- 不起代理、不占端口、不改 `.env`

## 当前状态：已恢复

**2026-12-01 16:00 起，同样的请求不再触发 `refusal`。**

用完整真实请求（system 27064 字符、68 个 tools、`dsh_session_log` 101KB、全套 DSH 标识头）重放 10 次：

```
end_turn × 2    tool_use × 4    （另 4 次同）
refusal × 0
```

所以故障窗口大约在 2026-12-01 凌晨那几个小时内，之后自行消失。

这个插件因此变成**可选的保险**：万一类似情况再出现，它能挡一层；平常不需要它也能正常工作。

## 要不要装

**先不装，直接用。**

在 DSH 里新建对话、选官方 DeepSeek 模型、发一句话：

- 正常回答 → 不需要这个插件
- 报 `CONTENT_REFUSED` → 再装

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

### 为什么必须重启

provider 在构造时取 `fetchImpl = options.fetch ?? globalThis.fetch`。插件如果比 provider 晚加载，那一层就已经拿到原始 fetch 引用了。重启之后 provider 重建，才会用上包装后的版本。

**只需要重启这一次**，之后永久生效。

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

- 这是绕过请求头来源识别的本地适配层，**不是破解**。官方 API 的计费、限流、模型能力全都照旧。
- `x-deepseek-harness-user-id` 原本用于按安装归因用量。去掉之后，官方的用量归因看不到这个安装的归属。
- **故障成因没有官方说明。** 上面的结论全部来自本地实测，观测窗口是 2026-12-01 凌晨到下午。官方为什么在那一窗口内对 DSH 身份返回 `refusal`、又为什么撤掉，我无法确认。
- 插件解决的是「请求头被来源识别」这一条路径。如果故障以别的方式复现，本插件可能无效。
- 只处理 `fetch`。若某个 provider 用别的传输方式，本插件管不到。
- 仅供个人使用与研究。请自行遵守服务条款和所在地法律。

## License

MIT
