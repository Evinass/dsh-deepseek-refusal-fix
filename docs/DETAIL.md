# DeepSeek 拒绝修复

绕开官方 DeepSeek 间歇出现的 `CONTENT_REFUSED` 故障。**建议装**：2026-12-01 首次出现，之后复发过一次。

## 现象：是某个词，不是随便什么

2026-12-01 凌晨，DSH 里用官方 DeepSeek 模型：

| 你说的话 | 结果 |
|---|---|
| 「自我介绍一下」 | 正常回答 |
| 接着发「iwara」 | **崩** |

```
LlmError: DeepSeek refused to answer under its content safety review
code: CONTENT_REFUSED
```

或者：

```
DeepSeek Messages stream: unsupported stop reason refusal
```

同一批会话前面正常聊天没事，一到那个词就崩；换第三方 provider 发同样的词就正常。

## 崩的那一刻

从会话日志翻出的原始流：

```
START[0] reasoning
END[0]   ""
START[1] text
TEXT[1]  "Iw" | "ara"
END[1]   "Iwara"
FINISH   CONTENT_REFUSED
```

重试一次：

```
START[0] reasoning
THINK[0] 先生说 "iw" "ara"
END[0]   "先生说\"iwara"
FINISH   CONTENT_REFUSED
```

**模型刚写出 `Iwara` 就断了。** 判定发生在输出流上：官方审查看着生成内容，命中就掐断整条流，返回 `stop_reason: "refusal"`。

`iwara` 是成人向 3D/MMD 站 `iwara.tv` 的名字，这类站名被归到敏感类。

## 当时是两个条件叠加

故障期间抓真实请求原样重放，只改请求头：

| 请求头 | 结果 |
|---|---|
| 带 `user-agent: deepseek-harness/...` | `refusal` |
| 带 `x-deepseek-harness-session-id` | `refusal` |
| 都去掉 | `end_turn` |
| `curl/8.4.0` | `end_turn` |
| 不发 `user-agent` | `end_turn` |

所以是：

1. **内容命中敏感词**
2. **请求自报 DSH 身份**

剥掉第 2 条，同样的内容就正常。

## 为什么整个会话死掉

官方 DeepSeek 两个入口：

| 入口 | 协议 | `refusal` |
|---|---|---|
| `https://api.deepseek.com/anthropic` | Anthropic Messages | 有 |
| `https://api.deepseek.com/chat/completions` | OpenAI 兼容 | 没有 |

DSH 走 Anthropic 那个，能收到 `refusal`；而 DSH 把它当硬错误，整个 turn 判死。

## 排除项

系统提示词内容、`AGENTS.md`、工具描述措辞、服务端 `web_search_20250305` 工具、模型选择、`thinking` 开关——都不是触发条件。

## 这个插件做什么

包装 `globalThis.fetch`，只在目标 host 命中 `api.deepseek.com` 时删掉：

- `user-agent`
- `x-deepseek-harness-user-id`
- `x-deepseek-harness-session-id`

不改 body、模型、认证头、响应流；不起代理、不占端口、不改 `.env`。

**它不改变模型会不会拒绝一个词**，只去掉「因为你是 DSH 所以审得更严」这一层。

## 复发记录

**不是一次性故障。**

| 时间 | 状态 |
|---|---|
| 2026-12-01 凌晨 | 首次出现，多个会话连续 `CONTENT_REFUSED` |
| 2026-12-01 16:00 | 暂时消失。完整请求重放 10 次，0 次 `refusal` |
| **2026-12-07 22:39** | **复发。插件关闭状态下，同一会话 turn 493 / 494 连炸两次** |

复发那次用户只发了「何意味」三个字，照样炸——模型要在思考里复述上一轮查到的游戏名，一写出来流就被掐断。打开插件后同样的词正常输出。

这是唯一一次拿到「同一份内容、插件开与关」的直接对照：关着炸两次，开着正常。

## 生效条件

**安装后重启 DSH 一次。** provider 在构造时取 `fetchImpl = options.fetch ?? globalThis.fetch`，插件晚于它加载就拿不到包装版。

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

- 去掉请求头来源识别的本地适配层，不是破解内容审查；模型该拒的词还是会拒
- `x-deepseek-harness-user-id` 原本用于按安装归因用量，去掉后官方看不到该安装的归属
- **成因没有官方说明**，上述结论全部来自本地实测，观测窗口 2026-12-01 凌晨至下午
- 只处理 `fetch`，别的传输方式管不到

## 卸载

Plugin Manager 里禁用或移除 `deepseek-refusal-fix`，重启 DSH。
