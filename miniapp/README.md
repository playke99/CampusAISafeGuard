# 校园安全助手 · 移动端小程序

与主系统共用 `/api/v1` REST API，实现移动端预警接收、现场事件上报、快速干预与事件溯源。

## 1. 导入运行

1. 打开微信开发者工具 → 导入项目 → 选择 `miniapp/` 目录；
2. AppID 可选「测试号」，项目已配置 `urlCheck: false`；
3. 启动主系统：`python -m server.main`（默认 8100 端口）；
4. 真机调试时，把 `app.js` 中 `baseUrl` 改为电脑局域网 IP（如 `http://192.168.1.10:8100/api/v1`）。

## 2. 页面结构

| 页面 | 路径 | 能力 |
| --- | --- | --- |
| 登录 | `pages/login/login` | 账号登录、演示账号快捷填充、Token 会话保持 |
| 预警中心 | `pages/alerts/alerts` | 今日预警/待处置/红色未闭环统计、级别筛选、20s 轮询、下拉刷新 |
| 预警详情 | `pages/detail/detail` | 研判报告、受理、四类干预、闭环归档 |
| 事件上报 | `pages/report/report` | 级别/类型/地点/描述，写入事件中心与审计日志 |
| 数据查询 | `pages/query/query` | 事件筛选、工单查询与闭环 |
| 事件溯源 | `pages/trace/trace` | 六节点时间轴与关联记录统计 |

## 3. 权限对齐

小程序不自行判断权限边界，所有按钮动作均调用后端接口；后端按 `event.report` / `alert.handle` / `order.close` 等权限点校验，越权返回 403。页面仅根据 `/auth/me` 返回的权限集合隐藏无效入口。

## 4. 与 Web 端的数据同步

- 同一 SQLite 数据库、同一 REST API，无独立数据副本；
- 登录 Token 与 Web 端同源（Bearer），会话过期统一 401 重登；
- 事件上报使用 `POST /api/v1/events/report`，与 AI 事件共用 `EVT-*` 编号与溯源链路。

## 5. 跨平台说明

项目采用原生小程序语法（WXML/WXSS/JS），可直接导入微信开发者工具。迁移到飞书小程序或百度智能小程序时，按目标平台替换 `wx.*` 命名空间与 `project.config.json` 配置，页面结构与请求封装保持不变。
