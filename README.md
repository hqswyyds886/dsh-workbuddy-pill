# dsh-workbuddy-pill

<p align="center">
  <img src="preview/pill-preview.png" alt="dsh-workbuddy-pill 预览" width="820">
</p>

<p align="center">
  <a href="#安装"><img alt="DSH plugin" src="https://img.shields.io/badge/DSH-plugin-12bfa0"></a>
  <a href="#license"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="WorkBuddy multi-account" src="https://img.shields.io/badge/WorkBuddy-multi--account-58a6ff">
  <img alt="Zero credential access" src="https://img.shields.io/badge/credentials-never%20touched-critical">
</p>

给 [`@huai_xin/dsh-workbuddy`](https://www.npmjs.com/package/@huai_xin/dsh-workbuddy) 补上「**分账号积分胶囊 + 优先选号**」。

装好之后，DeepSeek Harness 输入框右侧（模型选择器旁）会多出一枚胶囊：

```
● 示例账号 · 剩余 883.59
```

点击它弹出账号面板，列出该部署（大陆版 / 海外版）下所有已登录 WorkBuddy 账号的剩余积分，每个账号一行，带「优先调用」按钮。选中的账号立刻排到请求第一位，胶囊变成：

```
● 示例账号 B · 剩余 2317.85  优先中
```

再用「恢复自动」回到插件原本的账号顺序。

## 功能

- **一眼看清用的谁、还剩多少**：胶囊只显示当前实际承担请求的那个账号自己的余额，不混算、不显示合计。
- **多账号面板**：同一部署下所有已登录账号的余额一目了然；点「⟳ 刷新积分」会重新读取。
- **优先选号**：点某账号的「优先调用」，下一次请求起该账号排在第一位；其余账号保持原顺序。
- **自动回退**：首选账号额度用尽、被限流或凭据失效时，插件照常自动切到下一个账号，与上游原有行为一致。
- **偏好持久化**：选号结果存 `$DSH_HOME/dsh-workbuddy/pill-prefs.json`，重启 DSH 依然生效。
- **大陆版 / 海外版各自独立**：两个部署各自记自己的优先账号，互不影响。
- **上游缺失自动降级**：没装或没启用 `@huai_xin/dsh-workbuddy` 时胶囊安静隐藏，不影响任何其它插件加载。

## 为什么放心用（凭证安全）

这个插件是专门为避免「多账号凭据被反复吊销」而设计的，四条红线：

| 红线 | 做法 |
| --- | --- |
| **不接触凭据** | 不读取、不写入上游的 `credentials.json` / `accounts-*.json`；账号列表和令牌全部通过上游插件自己的模块读取 |
| **不额外刷新令牌** | 余额查询直接复用插件当前的 access token 调只读的 `get-user-resource` 接口；只有上游回 401/403 时才调用上游插件自己的 `refreshRegion` 单飞续期一次 |
| **不改 `node_modules`** | 选号是在运行时包装上游 adapter 实例的 `accountOrder()`，纯内存操作；上游升级不会被覆盖，失败也只是退回原顺序 |
| **只写自己的文件** | 唯一写入的是 `$DSH_HOME/dsh-workbuddy/pill-prefs.json`（0600），内容只有选号偏好，没有任何凭据 |

> 为什么这很重要：WorkBuddy 的 refresh token 是按次轮换的，两个客户端拿着同一个 refresh token 各自刷新会互相把对方踢下线，几次之后上游就会返回 `12153 refresh token revoked`。本插件与上游共用同一个模块实例，因此也共用同一个刷新单飞锁（`refreshInFlight`），从根上避免并发刷新。

## 安装

### 方式一：从源码手动安装（推荐）

```bash
git clone https://github.com/hqswyyds886/dsh-workbuddy-pill.git
cd dsh-workbuddy-pill
```

把整个目录放到你的 DSH profile 的 `vendor/` 下，并在 `node_modules/` 里建一个同名链接（Windows 用 junction）：

```powershell
# 假设 profile 目录是 C:\Users\<你>\.dsh\profiles\<profile>
$profile = "C:\Users\<你>\.dsh\profiles\<profile>"
$target  = "$profile\vendor\dsh-workbuddy-pill"
New-Item -ItemType Junction -Path "$profile\node_modules\dsh-workbuddy-pill" -Target $target
```

然后编辑 profile 的 `package.json`：

1. 在 `dependencies` 里加一行：
   ```json
   "dsh-workbuddy-pill": "file:./vendor/dsh-workbuddy-pill"
   ```
2. 在 `dsh.profile.bundles` 数组末尾加一项：
   ```json
   "dsh-workbuddy-pill"
   ```

保存后重启 DSH（或等 HMR 热重载），输入框旁就会出现胶囊。

### 方式二：直接编辑 profile 配置

1. 把 `index.js`、`client.js`、`cordis.patch.yml`、`package.json` 复制到 `$DSH_HOME/dsh-workbuddy-pill/`。
2. 在 profile 的 `cordis.patch.yml` 末尾追加：
   ```yaml
   - id: workbuddy-pill
     name: 'dsh-workbuddy-pill'
     config: {}
   ```

### 前置条件

- DeepSeek Harness `0.3.0-rc.5` 及以上（依赖宿主提供的 `conversation.input.right` 插槽与 `webServer` 路由）
- 已安装并启用 [`@huai_xin/dsh-workbuddy`](https://www.npmjs.com/package/@huai_xin/dsh-workbuddy) `0.9.0`（已登录至少一个账号；本插件随其 `pool.js` / `auth.js` / `regions.js` 的内部导出适配）

## 使用

1. 正常和平时一样在 DSH 里选 WorkBuddy 的模型对话，输入框右侧的胶囊会显示当前账号和剩余积分。
2. 想换号：点胶囊 → 在面板里点目标账号的「优先调用」。偏好立即保存，下一次请求生效。
3. 想回到默认顺序：点胶囊 → 面板底部「恢复自动」。
4. 余额每 30 秒最多自动重读一次（宿主侧缓存），点「⟳ 刷新积分」可强制重读。

## 原理

```
DSH 输入框右侧 conversation.input.right
        └─ dsh-workbuddy-pill/client.js  ← 胶囊 + 账号面板（React，无构建步骤）
                 │ 同源 fetch
                 ▼
        /workbuddy-pill/state        → 各账号昵称 + 余额 + 选号偏好
        /workbuddy-pill/prefer       → 写入 pill-prefs.json
        /workbuddy-pill/refresh      → 清缓存重读
                 │ 导入上游插件自己的模块（同一个模块实例 → 同一个刷新单飞锁）
                 ▼
        @huai_xin/dsh-workbuddy
          ├─ src/account/pool.js    账号列表（listAccounts / accountSlots）
          ├─ src/account/auth.js    读令牌 / 单飞续期 refreshRegion
          └─ src/core/regions.js    部署定义（cn / intl）
                 │ 运行时包装
                 ▼
        adapter.accountOrder() 把偏好账号提到第一位，其余保持原顺序回退
```

余额口径与上游 `credits.js` 完全一致：只统计未过期、未关闭的积分包，`CycleCapacityRemain` 优先于 `CapacityRemain`，`total` 为可用余额之和，`daily` 单独归出签到来源的部分。

## 文件结构

```
dsh-workbuddy-pill/
├─ index.js           Host 半身：/workbuddy-pill/* 路由、余额只读查询、accountOrder 包装
├─ client.js          浏览器半身：输入框右侧胶囊与账号面板
├─ cordis.patch.yml   bundle 补丁（挂一个 Host 行）
├─ package.json       DSH 包清单（dsh.bundle + dsh.client）
├─ docs/
│  └─ pill-preview.html  宣传页截图对应的静态 HTML（演示数据）
└─ preview/
   └─ pill-preview.png    预览图
```

## 数据文件

| 文件 | 内容 |
| --- | --- |
| `$DSH_HOME/dsh-workbuddy/pill-prefs.json` | 选号偏好：`{ "version": 1, "regions": { "cn": "", "intl": "" } }`，空字符串 = 跟随插件自动顺序 |

本插件不产生任何其它文件。

## 常见问题

**胶囊不见了？**
- 先确认当前会话选的是 `@huai_xin/dsh-workbuddy/cn` 或 `/intl` 的模型（胶囊只在选中 WorkBuddy 模型时显示）。
- 再确认 `@huai_xin/dsh-workbuddy` 已登录至少一个账号。
- 上游升级大版本后若内部模块路径变化，胶囊会自动降级隐藏，需要适配 `index.js` 顶部导入的三个内部模块。

**点「优先调用」后下一个请求真的换号了吗？**
是。偏好账号被排进 `accountOrder()` 第一位，插件按这个顺序发请求；如果它恰好不可用（额度耗尽/限流/凭据失效），会自动落到后面的账号，所以不会让请求白失败一次。

**会不会导致凭据被吊销？**
不会。本插件不写凭据文件、不主动刷新令牌、不并发刷新；余额读取用当前 access token 直连只读接口，401/403 时才请上游单飞续期一次。详见上文「为什么放心用」。

## 与 dsh-model-picker 的关系

本插件只挂输入框右侧的胶囊插槽，不替换模型选择器；装有 `@huai_xin/dsh-model-picker` 或使用原生选择器都能同时工作（当前模型 provider 优先从宿主的 `modelSelection` 投影读取，原生选择器则退回到读取选择器上的 `data-provider-id`）。

## License

MIT
