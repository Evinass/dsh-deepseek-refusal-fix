# dsh-deepseek-refusal-fix

DSH（DeepSeek Harness）插件：绕开 2026-12-01 出现的一次 `CONTENT_REFUSED` 故障。

> **先看这段再决定装不装。**
>
> 这次故障**已经自行消失**。同一天下午起，同样的输入、同样的请求，官方端点不再返回 `refusal`。
>
> 这个插件是**保险**，不是必需品。你现在用 DSH + 官方 DeepSeek 发一句会出问题的话试试——不炸，就不需要装。

---

## 现象：是某个词，不是随便什么

2026-12-01 凌晨，在 DSH 里用官方 DeepSeek 模型：

| 你说的话 | 结果 |
|---|---|
| 「自我介绍一下」 | 正常回答 |
| 然后发「iwara」 | **崩** |

会话当场死掉：

```
LlmError: DeepSeek refused to answer under its content safety review
code: CONTENT_REFUSED
```

有时报另一个：

```
DeepSeek Messages stream: unsupported stop reason refusal
```

**关键点是「不是随便什么都会崩」。** 同一批会话里，前面正常聊天没事，一到那个词就崩。发 `iwara` 崩，发「你好」不崩。

换第三方 provider（硅基流动之类）发同样的词，完全正常。

## 崩的那一刻发生了什么

这是最有说服力的证据。从会话日志里翻出来的原始流：

**第一次尝试**

```
START[0] reasoning
END[0]   ""                      ← 思考块，空的
START[1] text
TEXT[1]  "Iw" | "ara"            ← 正文刚开始吐
END[1]   "Iwara"                 ← 只吐出了这一个词
FINISH   CONTENT_REFUSED         ← 立刻被判拒
```

**重试一次**

```
START[0] reasoning
THINK[0] 先生说 "iw" "ara"       ← 连思考里提一下都算
END[0]   "先生说\"iwara"
FINISH   CONTENT_REFUSED
```

**模型刚写出 `Iwara` 就断了。** 没有回答内容，没有后续，就这一个词。第二次甚至只是在思考里写下「先生说 iwara」，同样被判。

这说明判定发生在**输出流上**：官方审查看着模型生成的内容，一旦命中就掐断整条流，返回 `stop_reason: "refusal"`。

## 为什么偏偏是这个词

`iwara` 是成人向 3D/MMD 动画站 `iwara.tv` 的名字。这类站名在被审查系统归到敏感类，所以模型一输出就被拦。

实测对照（故障期间，同一份请求体、同一个 key、同一个模型，只改请求头）：

| 请求头 | 结果 |
|---|---|
| 带 `user-agent: deepseek-harness/...` | `refusal`（3/3） |
| 带 `x-deepseek-harness-session-id` | `refusal`（2/2） |
| 两个都去掉 | `end_turn`，正常回答 |
| `user-agent: curl/8.4.0` | `end_turn`，正常回答 |
| 完全不发 `user-agent` | `end_turn`，正常回答 |

所以当时是两个条件叠加才炸：

1. **内容是敏感词**（`iwara` 这类）
2. **请求自报 DSH 身份**（那几个 `x-deepseek-harness-*` 头 + `deepseek-harness` 的 UA）

剥掉第 2 条，同样的 `iwara` 内容就能正常回答。

这也解释了一个常见困惑——「同样用官方 API，别的客户端就没事」。别的客户端走 OpenAI 兼容入口，而且不自报 DSH 身份，两条都不占。

## 为什么 DSH 会整个会话死掉

官方 DeepSeek 有两个协议入口：

| 入口 | 协议 | `refusal` |
|---|---|---|
| `https://api.deepseek.com/anthropic` | Anthropic Messages | **有** |
| `https://api.deepseek.com/chat/completions` | OpenAI 兼容 | 没有这个值 |

DSH 的 DeepSeek provider 走 Anthropic 那个，所以它**能收到** `stop_reason: "refusal"`。

而 DSH 把这个值当**硬错误**处理：`CONTENT_REFUSED`，整个 turn 判死，会话没法继续。

别的客户端看不到这个问题，一部分原因就是它们走 OpenAI 入口，那个协议里根本没有 `refusal` 这个 stop reason。

## 排除项

故障期间验证过、**都不是**触发条件的：

- 系统提示词内容（27064 字符的 system，配 DSH 身份重放，不拒）
- `AGENTS.md` 塞在 user message 里
- 工具描述里的敏感措辞（含成人内容的工具说明）
- 服务端 `web_search_20250305` 工具
- 模型选择（`deepseek-flash` / `deepseek-v4-pro`）
- `thinking` 开关

## 这个插件做什么

包装 `globalThis.fetch`，只在请求的目标 host 命中 `api.deepseek.com` 时，删掉三个标识头：

- `user-agent`
- `x-deepseek-harness-user-id`
- `x-deepseek-harness-session-id`

也就是把上面「第 2 条」去掉，让敏感词内容的审查回到和普通客户端一样的路径。

- 不改 body、不改模型名、不改认证头、不改响应流
- 不缓存、不重写回复内容
- 其他任何域名的请求原样放行
- 不起代理、不占端口、不改 `.env`

**它不改变模型会不会拒绝一个词**——它只去掉「因为你是 DSH 所以审得更严」这一层。

## 当前状态：已恢复

**2026-12-01 16:00 起，同样的请求不再触发 `refusal`。**

用完整真实请求（`system` 27064 字符、68 个 tools、`dsh_session_log` 101KB、全套 DSH 标识头、内容就是 `iwara`）重放 10 次：

```
end_turn × 6    tool_use × 4
refusal  × 0
```

故障窗口大约在 2026-12-01 凌晨那几个小时，之后自行消失。

## 要不要装

**先不装，直接用。**

在 DSH 里新建对话、选官方 DeepSeek 模型、发一句你平时会说的话（包括你怀疑会触发的那种）：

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

- 这是去掉请求头来源识别的本地适配层，**不是破解内容审查**。模型该拒的词还是会拒，只是回到和普通客户端同一条路径。
- `x-deepseek-harness-user-id` 原本用于按安装归因用量。去掉之后，官方的用量归因看不到这个安装的归属。
- **故障成因没有官方说明。** 上面的结论全部来自本地实测，观测窗口是 2026-12-01 凌晨到下午。官方为什么在那个窗口内对 DSH 身份返回 `refusal`、又为什么撤掉，我无法确认。
- 插件解决的是「请求头被来源识别」这一条路径。如果故障以别的方式复现，本插件可能无效。
- 只处理 `fetch`。若某个 provider 用别的传输方式，本插件管不到。
- 仅供个人使用与研究。请自行遵守服务条款和所在地法律。

## License

MIT
