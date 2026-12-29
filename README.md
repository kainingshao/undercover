# 谁是卧底

Undercover (Who is the Spy) for 3–16 players, one phone each. Scan a QR code to join. No accounts, no app.

3–16 人，每人一部手机，扫码进房，不用注册。在线玩：https://wodi.play8.workers.dev

## 玩法

- 平民拿到同一个词，卧底拿到一个很像的词，白板没有词。轮流描述，投票找出卧底。
- 看词、发言、投票、开票都有倒计时，到时自动往下走，也可以全部手动。
- 投票时保密，开票时公开谁投了谁。平票加赛，再平票就没人出局。
- 白板出局时可以猜一次平民词，猜中直接赢。
- 6 类 179 组词，也可以自己出题。
- 人不够可以加机器人，一个人也能试玩。机器人不会推理，发言是套话，投票是随机的。

## 代码

| 文件 | 说明 |
| --- | --- |
| `src/game.js` | 游戏规则，不碰网络和存储：发词、发言、投票、胜负、积分、倒计时，以及每个人能看到什么 |
| `src/bots.js` | 机器人的名字和套话 |
| `src/words.js` | 词库，直接加词就行 |
| `src/worker.js` | Cloudflare Worker 接口和房间。每个房间是一个 Durable Object，用 WebSocket 同步，6 小时没动静自动清掉 |
| `public/` | 网页，没有构建步骤 |
| `test/simulate.mjs` | 模拟 4000 局，检查不会卡死、不会泄露别人的词 |

词和身份只在服务器上，每个玩家只会收到自己的词；出局或终局后才公布身份。

## 运行和部署

```sh
npm install
npm test         # 模拟对局
npm run dev      # 本地试玩
npm run deploy   # 部署到自己的 Cloudflare 账号，第一次会让你登录
```

部署后的地址是 `https://<name>.<你的子域>.workers.dev`，`name` 在 `wrangler.jsonc` 里改。

## 第三方内容

- [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator)（MIT，Kazuhiko Arase），放在 `public/qrcode.js`
- 字体 ZCOOL 快乐体和 Baloo 2（OFL），由 Google Fonts 加载
