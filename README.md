# Cal.diy for Dopame OS

Cal.diy（Cal.com 的 MIT 社区版）已适配为可离线运行的 Dopame OS 应用。应用内置 Next.js standalone 后端、Node.js 运行时和 PostgreSQL，不依赖远程网页壳或外部数据库服务。

- 上游项目：https://github.com/calcom/cal.diy
- 参考提交：`ae027bb70e694e2d2c44569f398d6cbcee0389b1`
- 许可证：MIT，见 `LICENSE`
- 迁移等级：B
- 目标平台：Linux x86_64
- acdev：1.2.3

## 核心功能

1. 注册并设置可用时间
2. 创建事件类型
3. 从另一个窗口的预约页面完成预约
4. 预约出现在列表中，并可改期或取消

## 安装

```bash
acdev install
acdev open calcom
```

首次打开会进入 Cal.diy 的管理员设置流程。应用数据保存在 `ACDE_APP_DATA` 下，关闭并重新打开不会丢失。

## 架构

- `server.js`：Dopame 后端入口、健康检查、启动页面和反向代理
- `src/runtime.js`：解压运行时、启动 PostgreSQL 和 Next.js
- `src/proxy.js`：转发页面、API、Cookie、重定向和流式响应
- `assets/calcom-bundle.tar.gz.part*`：Cal.diy standalone、静态资源、Prisma schema/migrations、Node.js 和空数据库模板
- `assets/postgres-bundle.tar.gz`：Linux x86_64 PostgreSQL 运行时

详细说明见 `docs/architecture.md`。

## 构建与验证

```bash
acdev check --platform linux
acdev build
```

构建产物位于 `.acde/`。当前包包含约 341 MB 后端资源，其中 Cal.diy bundle 为 4 个 80 MB 分片。

完整验收记录见 `docs/core-acceptance.md`，截图见 `docs/images/calcom-event-types.png`。

## 已知限制

- 仅支持 Linux x86_64。
- 未配置邮件服务，预约确认在应用内展示。
- Cal Video、外部日历同步和第三方 OAuth 集成不属于核心功能清单。
