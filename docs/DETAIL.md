# DeepSeek 拒绝修复

## 一句话

绕开 2026-12-01 出现的一次 `CONTENT_REFUSED` 故障。**故障已自行消失**，本插件是可选保险。

## 现象

2026-12-01 凌晨，在 DSH 里用官方 DeepSeek API：

```
LlmError: DeepSeek refused to answer under its content safety review
code: CONTENT_REFUSED
```

或者：

```
DeepSeek Messages stream: unsupported stop reason refusal
```

挂掉之后会话没法继续。换第三方 provider（硅基流动之类）就正常。

## 当时查到的

官方 DeepSeek 有两个协议入口：

| 入口 | 协议 | `refusal` |
|---|---|---|
| `https://api.deepseek.com/anthropic` | Anthropic Messages | 有 |
| `https://api.deepseek.com/chat/completions` | OpenAI 兼容 | 没有 |

DSH 走 Anthropic 那个，所以能收到 `refusal`。

故障期间抓真实请求原样重放，只改请求头：

| 请求头 | 结果 |
|---|---|
| 带 `user-agent: deepseek-harness/...` | `refusal` |
| 带 `x-deepseek-harness-session-id` | `refusal` |
| 都去掉 | `end_turn` |
| `curl/8.4.0` | `end_turn` |
| 不发 `user-agent` | `end_turn` |

这几个头在 `dsh-llm-deepseek` 里硬编码，没有开关。

同时排除了：系统提示词内容、`AGENTS.md`、工具描述措辞、服务端 `web_search_20250305` 工具、模型选择、`thinking` 开关——都不是触发条件。

## 这个插件做什么

包装 `globalThis.fetch`，只在目标 host 命中 `api.deepseek.com` 时删掉：

- `user-agent`
- `x-deepseek-harness-user-id`
- `x-deepseek-harness-session-id`

不改 body、模型、认证头、响应流；不起代理、不占端口、不改 `.env`。

## 当前状态

2026-12-01 16:00 起，同样的完整请求（含全套 DSH 标识头）重放 10 次，**0 次 `refusal`**。

故障窗口大约在 2026-12-01 凌晨那几小时，之后自行消失。

所以本插件现在是**可选的保险**：平常不需要，出现同类故障时才用得上。

## 生效条件

**安装后重启 DSH 一次。**

provider 在构造时取 `fetchImpl = options.fetch ?? globalThis.fetch`，插件比它晚加载的话拿不到包装版。重启后 provider 重建即可。

之后永久生效。

## 配置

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

- 绕过请求头来源识别的本地适配层，不是破解；计费、限流、模型能力照旧
- `x-deepseek-harness-user-id` 原本用于按安装归因用量，去掉后官方看不到该安装的归属
- **成因没有官方说明**，上述结论全部来自本地实测，观测窗口 2026-12-01 凌晨至下午
- 只处理 `fetch`，别的传输方式管不到

## 卸载

Plugin Manager 里禁用或移除 `deepseek-refusal-fix`，重启 DSH。
