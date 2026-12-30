# dsh-workbuddy-pill v1.0.0

给 [`@huai_xin/dsh-workbuddy`](https://www.npmjs.com/package/@huai_xin/dsh-workbuddy) 补上「分账号积分胶囊 + 优先选号」。

## 亮点

- **输入框右侧积分胶囊**：`● 账号名 · 剩余 1280.5`，只显示当前实际承担请求的那个账号自己的余额。
- **账号面板**：列出同一部署下所有已登录 WorkBuddy 账号的余额，每个账号一行。
- **一键优先调用**：点「优先调用」把该账号排到请求第一位，胶囊显示「优先中」；「恢复自动」回到插件默认顺序。
- **自动回退不变**：首选账号额度用尽 / 限流 / 凭据失效时，其余账号照常自动接手。
- **大陆版 / 海外版各自独立**，偏好持久化到 `$DSH_HOME/dsh-workbuddy/pill-prefs.json`。

## 凭证安全

- 不读取、不写入上游的 `credentials.json` / `accounts-*.json`。
- 余额查询复用当前 access token 调只读接口，不主动刷新令牌；仅 401/403 时调用上游自己的单飞续期一次。
- 不改 `node_modules`：选号通过运行时包装上游 adapter 的 `accountOrder()` 实现。
- 上游插件缺失或改名时自动降级隐藏，不影响其它插件。

## 安装

把仓库克隆到 DSH profile 的 `vendor/dsh-workbuddy-pill/`，在 `node_modules` 建同名 junction，并在 profile 的 `package.json` 里加依赖 `"dsh-workbuddy-pill": "file:./vendor/dsh-workbuddy-pill"` 与 `dsh.profile.bundles` 末尾的 `"dsh-workbuddy-pill"`，重启 DSH 即可。详见 README。

## 前置条件

- DSH `0.3.0-rc.5` 及以上
- `@huai_xin/dsh-workbuddy` `0.9.0`（已登录至少一个账号）
