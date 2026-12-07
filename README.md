# Cal.diy for Dopame OS

Cal.com 的 MIT 社区版调度应用，正在迁移到 Dopame OS。

- 上游项目：https://github.com/calcom/cal.diy
- 许可证：MIT
- 迁移等级：B
- 当前状态：已认领，迁移进行中

## 核心功能

1. 注册并设置可用时间
2. 创建事件类型
3. 从另一个窗口的预约页面完成预约
4. 预约出现在列表中，并可改期或取消

## 迁移方向

使用 Next.js standalone 构建作为后端，随包携带 PostgreSQL；预约链接需要在应用内打开。邮件确认不在核心功能清单内，需在应用内展示确认结果。
