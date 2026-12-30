# Changelog

## 1.0.0 — 2026-12-30

- 首个版本：为 `@huai_xin/dsh-workbuddy` 增加分账号积分胶囊与优先选号。
- Host：`/workbuddy-pill/{state,prefer,refresh}` 只读余额查询、选号偏好持久化、运行时包装 `accountOrder()`。
- Client：输入框右侧胶囊 + 账号面板（剩余积分 / 优先调用 / 恢复自动 / 刷新积分）。
- 安全：零凭据接触、不额外刷新令牌、不改 `node_modules`、上游缺失自动降级。
