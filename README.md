# 产品券商城

面向手机浏览器的产品券商城，包含用户 H5、独立管理后台和 Express API。沿用参考项目 `D:\work\mskj\backups\project\mskj` 的 Vue 3、Vite、Node.js、Express、MySQL 技术路线，在当前目录独立搭建。

**当前状态（2026-10-25）：默认页面已接入真实 MySQL 业务，支持账号、邀请码、商品、产品券、订单、团队差额返利和每日补查。** 本地开发环境已准备；尚未发布到远程服务器。

## 本地启动

环境：Node.js 22.12+、pnpm 10.15.0、MySQL 8+。本机 Docker 容器名为 `zsyy-mysql`，MySQL 仅本机监听 3308，使用独立开发和测试数据库。

```powershell
docker start zsyy-mysql
pnpm install
pnpm dev
```

本机没有全局 pnpm 时：

```powershell
node .tools/node_modules/pnpm/bin/pnpm.cjs install --store-dir .cache/pnpm
node scripts/dev.mjs
```

新环境可通过 `node scripts/setup-local.mjs` 准备独立 Docker MySQL 及忽略的本地配置；使用已有 MySQL 时，复制 `.env.example` 到 `.env` 并填写连接信息，再运行 `node packages/backend/src/initialize.js`。已有配置和数据不会被初始化脚本清空。

| 入口 | 地址 |
| --- | --- |
| 手机端 | http://localhost:3011/ |
| 独立后台 | http://localhost:3011/admin/ |
| 健康接口 | http://localhost:3011/api/health |
| 后端 API | http://127.0.0.1:3000/api/ |

手机与电脑同一网络时，把 localhost 替换为电脑当前局域网 IP。真实数据存储在数据库，支持多设备访问；正常模式不读取演示余额。

本机管理员和根用户的初始账号密码见忽略文件 `.cache/development-accounts.md`。根用户登录后可分享邀请码，普通用户通过邀请码注册。初始余额为 0，由后台发券。登录凭据使用各自 HttpOnly Cookie，不写入 localStorage。

## 功能

| 模块 | 内容 |
| --- | --- |
| 首页 | 公司介绍、品牌展示图片，后台维护 |
| 商城 | 商品搜索、分类、分页、详情、数量选择、产品券购买 |
| 订单 | 本人订单分页、订单号搜索、商品及下单地址快照 |
| 管理 | 个人资料、默认地址、产品券余额及流水、邀请码与注册链接、团队、返利明细、退出登录 |
| 后台 | 管理员登录、运营概览、商品新增编辑与上下架、图片 URL 和分类、用户查询及详情、指定用户发券、订单筛选、返利查询、公司内容、补查和异常记录 |

产品券可由后台发放、转账或获得收益。用户及管理员可发起提现，确认后立即扣券，手续费为 6%，支付宝转账在线下处理。不提供充值、线上现金交易、退款、取消订单、确认收货或线上物流。下单扣券即记消费，收货信息用于线下发货。

## 收益规则

- 后台新增和编辑商品时可设置正数单价，最小 0.01 券。下单按成交单价乘数量扣券，调价不改变历史订单。奖励与售价无关。每件佣金由商品设置，默认 200 券，可为 0。直属上级及其上最近两名联创按同一金额逐件获奖。直属已购满 10 人自动成为联创，后台手动设置后一直以最后一次设置为准。
- 直推和联创合计达到 3000 券的当件全额发放，允许超出，之后暂停。遇到暂停的应获奖者即停止向上查找。本人购买开启新轮，历史累计保留。
- [规则、迁移与验收](docs/02-business-rules.md)涵盖多件订单、跨轮、历史数据和对账。

## 开发与验证

```powershell
node scripts/test.mjs
node scripts/build.mjs
node scripts/smoke.mjs
```

`test.mjs` 包括模型、组件和独立 MySQL 测试库的接口测试；测试库必须与开发库不同且以 `_test` 结尾。`smoke.mjs` 在开发库保留独立联调用户、一次发券和一次订单，用幂等键支持重跑，不在生产执行。

构建输出：`packages/mobile-h5/dist` 与 `packages/admin/dist`；后台资源前缀 `/admin/`。开发 API 通过两个 Vite 服务代理至 3000。真实业务入口不带 preview 参数；旧演示入口仅在 `/?preview=1` 或 `/admin/?preview=1` 启用，演示数据与 MySQL 隔离。

## 项目结构

```text
packages/backend/     Express、MySQL、账务事务、补查与维护命令
packages/mobile-h5/   手机四页及登录注册
packages/admin/       独立管理后台
packages/shared/      API 客户端、账户状态与公共组件
scripts/              本地准备、启动、构建、测试、HTTP 验收
deploy/               现有服务器的 Nginx 和 systemd 配置示例
docs/                 业务规则、设计与运行文档
```

## 文档

- [运行、真实业务与维护指南](docs/10-fullstack-guide.md)
- [业务与返利规则](docs/02-business-rules.md)
- [需求范围](docs/01-product-requirements.md)
- [框架设计](docs/03-architecture.md)
- [数据库设计](docs/04-database-design.md)
- [API 设计基线](docs/05-api-design.md)
- [UI 设计](docs/08-ui-design.md)
- [历史检查报告](docs/09-local-audit-2026-10-24.md)
- [完整文档索引](docs/README.md)

账务以 MySQL 为准，Redis 不作为必要依赖。首版账务写入采用数据库互斥行保证并发正确性；批次补查释放锁并保存游标，生产高吞吐优化留待实际容量验证。维护 SQL 前备份并停止受影响账务写入，优先使用已提供的维护命令。
