# 家里点菜

洺辰点菜，爸爸看单做菜，两边打开同一个链接实时同步。

- 洺辰：打开链接，点菜单上的菜就下单，可写备注、自定义菜名、给爸爸留言。
- 爸爸：打开带 `?role=dad` 的链接，直接是做菜界面，大字大按钮，点「开始做」「做好了」。
- 点单状态：待做 → 在做 → 做好了（或已取消），两边每 3 秒自动刷新。

## 技术

- 前端：原生 HTML/CSS/JS（`public/`），移动端优先，无构建工具。
- 后端：Node.js + Express（`server.js`），REST API：`/api/state`、`/api/orders`、`/api/messages`。
- 数据：有 `DATABASE_URL` 时用 PostgreSQL（自动建表）；没有时内存兜底（重启清空，仅本地开发）。

## 本地运行

```bash
npm install
npm start        # http://localhost:3000
npm test         # 内存模式自测
```

## Render 部署

- Web Service：runtime Node，build `npm install`，start `npm start`，health check `/healthz`。
- 环境变量：`DATABASE_URL` 填 Render Postgres 的 Internal Connection String。
- 免费版注意：Web 服务闲置 15 分钟休眠，首次打开约等 1 分钟；免费 Postgres 30 天到期，到期前要迁移或重建（点单数据不重要，重建即可，留言会丢）。

## 注意

链接没有密码，谁拿到链接谁能点菜和留言，不要公开发到网上。
