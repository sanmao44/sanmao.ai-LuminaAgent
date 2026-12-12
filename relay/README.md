# SANMAO.AI 公共媒体中转服务

公共媒体中转让远程模型读取用户电脑上的参考图片、音频和视频。发行版默认使用 `relay/default-config.json` 配置的 Cloudflare Workers Free + D1 共享服务；普通用户无需注册 Cloudflare、配置域名或自行部署。没有共享地址的旧版本/自建版本仍会按需尝试免费临时通道。免费服务仍受平台额度、账号限制和可用性影响，不能保证绝不中断。

## 面向普通用户

Windows 本机、Windows 局域网、macOS 和 Linux 启动器会检查已配置的服务商是否需要公网媒体地址。需要时，如果没有配置共享中转地址，启动器会自动建立临时 Quick Tunnel；服务停止时通道也会关闭，网络不可用时文本和普通图片功能仍可使用。

如果项目之后部署了共享 Worker，可将它的 HTTPS 根地址写入 `relay/default-config.json` 的 `defaultMediaRelayUrl`，让所有用户共用稳定地址并跳过本机临时通道。留空即使用按需临时通道。

发布 ZIP 和 macOS DMG 时，打包校验允许共享地址留空；非空时必须是公网 HTTPS 根地址。不要把 `MEDIA_SIGNING_KEY` 写入该文件或任何应用包，它只应保存在自托管 Worker secret 中。

## 当前共享服务与维护部署

当前共享服务地址由 `relay/default-config.json` 配置，已部署至 Cloudflare Workers Free + D1。新构建会自动内置这个地址；已经安装的旧版需要通过正式更新获得配置，不需要每位用户单独设置。以下步骤仅供维护者重建或迁移共享 Worker。

适合需要一个全体用户共用的固定 HTTPS 中转地址的维护者。服务使用 `workers.dev`，不需要自购域名或 R2；图片、音频、视频按 1.9 MB 分块保存在 D1，签名链接 30 分钟失效，Worker 每 5 分钟清除过期数据。

1. 安装 Wrangler 并登录 Cloudflare：

```bash
npm install --global wrangler
npx wrangler login
```

2. 创建 D1 数据库：

```bash
npx wrangler d1 create sanmao-media-relay --config relay/cloudflare/wrangler.jsonc
```

把命令返回的 `database_id` 填入 `relay/cloudflare/wrangler.jsonc` 的 `d1_databases[0].database_id`，然后应用表结构并部署：

```bash
npx wrangler d1 migrations apply sanmao-media-relay --remote --config relay/cloudflare/wrangler.jsonc
npx wrangler deploy --config relay/cloudflare/wrangler.jsonc
```

3. 给 Worker 设置一个至少 32 字节的随机签名密钥。不要把密钥写入仓库或发行包：

```bash
npx wrangler secret put MEDIA_SIGNING_KEY --config relay/cloudflare/wrangler.jsonc
```

`secret put` 会发布新 Worker 版本。部署后用 `https://<worker-host>/api/health` 确认返回 `200`、`"ok":true`、`"relay":"d1"`，并实际测试图片、音频、视频上传和签名链接回读。

4. 验证通过后，把 Worker 的 HTTPS 根地址填入仓库根目录 `relay/default-config.json` 的 `defaultMediaRelayUrl`。该地址会由应用发行版内置，普通用户安装/更新应用后自动共用，不需要自己注册、配置域名或复制地址。

## 免费额度和停用

- 账户必须保持 Cloudflare Workers Free 方案；不要启用 Workers Paid 或 R2。免费方案额度耗尽时请求会失败并等待额度重置，不会自动切换到付费资源。
- 为保护免费的 D1 共享容量，中转按滚动 24 小时限制最多 300 MiB 上传量、最多 3,000 次上传；并保留每 IP 每分钟 10 次限流。达到项目方共享上限时，新上传返回 `429`，稍后再试。平台自身免费额度也可能因账户其他资源消耗而提前用尽。
- 30 分钟后签名媒体不可读；清理任务每 5 分钟运行。不要上传不应交给所选模型服务商处理的媒体。
- 暂停新上传：在 Worker 变量中将 `MEDIA_UPLOADS_ENABLED` 设为 `false` 并部署。健康检查和新上传会返回 `503`，已经签名的媒体仍可读取到各自 30 分钟到期。完全停服可删除 Worker 与其 D1 数据库。
- 免费服务仍受 Cloudflare 平台故障、免费额度和账号限制影响；不能承诺绝对不停机或无限容量。

## 高级用户自托管 Docker relay

1. 准备一个域名，把 DNS A/AAAA 记录指向服务器，并确保服务器 `80/443` 端口可访问。
2. 将 `relay/.env.example` 复制为 `relay/.env`，填写 `SANMAO_RELAY_DOMAIN`、`SANMAO_RELAY_PUBLIC_BASE_URL`、随机的 `SANMAO_MASTER_KEY` 和至少 32 字节随机值的 `SANMAO_MEDIA_RELAY_UPLOAD_TOKEN`。可用 `openssl rand -hex 32` 生成后者。域名配置必须一致。
3. 在仓库根目录执行：

```bash
docker compose -f relay/docker-compose.yml --env-file relay/.env up -d --build
```

4. Caddy 会申请和续期 HTTPS。检查 `https://你的域名/api/health`，再将该地址配置为 SANMAO.AI 服务端的 `SANMAO_MEDIA_RELAY_URL`，并在该服务端配置相同的 `SANMAO_MEDIA_RELAY_UPLOAD_TOKEN`。上传令牌只用于自托管 relay，不能放入浏览器端配置、仓库或公开配置文件；Cloudflare Worker 共享 relay 仍使用其单独的限流保护。

## 接口与兼容性

- `POST /api/relay/media`：Worker 接受受限 MIME 的原始图片、音频或视频请求体；自托管服务支持 `multipart/form-data`（`file` 和 `kind=image|audio|video`）。本站限制图片 30 MiB、MP3/WAV/OGG/FLAC/AAC/M4A 音频 25 MiB、MP4/MOV/WebM 视频 25 MiB。
- `GET /api/relay/media/<token>`：读取短期签名图片、音频或视频。
- `GET /api/health`：健康检查。

客户端只转发本地媒体，不会转发已有公网媒体 URL。Worker 对图片执行轻量格式/尺寸检查，对音频和视频检查容器签名及大小；Worker 本身不承担媒体转码。
