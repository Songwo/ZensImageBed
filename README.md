<p align="center"><img src="public/zens.svg" width="66" alt="" /></p>

# ZensImage 2

一个可以部署到 Cloudflare Workers 的个人图床。默认进入图库，在同一页选择、拖入或粘贴图片，上传后直接复制链接。支持桌面与手机、浅色与暗色主题。

**[从旧版升级](#从旧版升级) · [全新部署](#全新部署) · [本地运行](#本地运行) · [接口说明](#api)**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Songwo/ZensImageBed/tree/4de9713d73748ebc45639b566eff3fe1df27efd6)

**已有图床请使用[旧站升级流程](#从旧版升级)。** 上方按钮用于新装，固定到这次通过测试的 [v2 代码版本](https://github.com/Songwo/ZensImageBed/tree/4de9713d73748ebc45639b566eff3fe1df27efd6)。

![ZensImage v2 桌面图库实拍](docs/gallery.jpg)

<details>
<summary>查看批量上传和手机界面</summary>

![上传完成后可逐张或批量复制链接](docs/upload.jpg)

<img src="docs/mobile.jpg" alt="手机上传队列" width="320" />

</details>

- **图库**按日期排列。网格和列表可以切换，支持全库搜索、目录和标签筛选、收藏、批量移动、回收站和大图详情。可在未筛选的全部图片中拖动同一天的图片排序。
- **上传队列**最多同时处理 3 张，支持单独取消和重试。批量复制按选图顺序输出 URL、Markdown、HTML 或 BBCode。浏览器会记住上次选的链接格式。
- **图片处理**默认原样上传。可将静态 JPEG / PNG 转成最长边不超过 2400 像素的 WebP，或清除 JPEG / PNG 常见的 EXIF、定位与文本元数据。直接移除 JPEG 的 EXIF 也会去掉方向标记。标签建议取自文件名，点选后才会应用到本批图片。
- **存储**由 R2 保存原图，D1 保存图库索引、排序、标签和动态密钥摘要。列表从 D1 分页查询，无需逐张请求 R2 元数据。Next.js 导出静态界面，Worker 负责登录、API 和图片访问。只需部署这一个 Worker。

## 从旧版升级

> [!IMPORTANT]
> **要保留旧外链，请继续使用原来的 R2 桶和图片域名。** 保留原来的管理站域名和路由才能让第三方应用继续使用已有的 API 地址。迁移不会自动切换 DNS、复制图片或删除旧数据。新站需要重新登录，已打开的旧图库请刷新后再翻页。

### 1. 先检查旧站

- 备份旧 R2 对象、排序数据、环境变量和 DNS 设置。记录几条有代表性的旧图片链接，包括带中文目录的链接。
- v1 将动态 API 密钥明文保存到 `.imagebed/meta/apikeys.json`。若图片桶开放读取，先确认自定义域和 `r2.dev` 两条路径均无法访问内部文件，清除相关缓存。自定义域可用 WAF 规则拦截 `/.imagebed/`。单独检查 `r2.dev`，自定义域的规则无法覆盖它。若它承担旧外链，请先将敏感文件隔离到私有位置。任何可能已暴露的密钥都应轮换。参阅 [R2 公开访问](https://developers.cloudflare.com/r2/buckets/public-buckets/)。
- 使用 Node.js 24、npm 和已开通 R2 的 Cloudflare 账户。在项目根目录运行 `npm ci`，然后 `npx wrangler login`。确认所选账户拥有原桶。

### 2. 创建独立的 v2 站点

替换下面两项示例值。第一条仅预览计划。第二条使用新名字创建 Worker 和 D1，在原桶建立绑定，执行数据库迁移并发布新站。

```sh
npm run setup -- --bucket original-pics --domain https://img.example.com --plan
npm run setup -- --bucket original-pics --domain https://img.example.com
```

首次运行会生成两个**只保存在本机**的配置文件。不要上传到 Git。请另行安全备份。

| 文件 | 用途 |
| --- | --- |
| `wrangler.local.jsonc` | 独立 Worker 名称、原桶 `IMAGES`、图片域 `R2_PUBLIC_DOMAIN`、新 D1 的 `DB` 绑定 |
| `.env.production.json` | 随机生成的 `ADMIN_PASSWORD` 和 `SESSION_SECRET`，通过 Wrangler 作为 Secrets 发布。登录时从这里读取密码 |

如果使用旧静态 `API_KEY`，可在本机的 `.env.production.json` 增加同名字段并执行 `npm run deploy:upgrade`。也可用 `npx wrangler secret put API_KEY --config wrangler.local.jsonc` 单独设置。不要把密钥放入 `vars` 或 `NEXT_PUBLIC_*`。

**旧排序在 KV 时**，在 `wrangler.local.jsonc` 顶层加入下面的绑定，再运行 `npm run deploy:upgrade`。旧排序在 R2 时默认读取 `.imagebed/meta/order.json`，自定义过路径的用户可在 `vars` 中指定 `ORDER_R2_KEY`。

```json
"kv_namespaces": [{ "binding": "ORDER_KV", "id": "原 KV 命名空间 ID" }]
```

### 3. 建立索引，再切换流量

1. 打开新 Worker 的临时地址，登录后进入「存储与迁移」。核对图片域名，点击「导入图片」。每批最多扫描 40 个对象，请保持页面打开。内部文件、空对象和不支持的扩展名会跳过。重复执行只补缺失记录，已整理的标签、逻辑目录和收藏会保留。
2. 如果需要恢复旧版排序，等图片全部导完再点击「导入排序」。此操作会覆盖相关图片现在的排列。导入成功并核验后可解除旧 KV 绑定。
3. 仅在确认旧动态密钥未外露时选择「导入密钥」。D1 保存摘要及展示前缀。已撤销的密钥无法通过再次导入恢复。旧明文文件不会自动删除，核验后应妥善隔离或清理。
4. 对照旧记录抽查数量、中文目录、旧链接、搜索、排序和 API 上传。原桶仍是共享的，测试中请勿永久删除真实图片。暂停旧站写入，再补导一次图片，最后将原管理域切换到新 Worker。图片域名继续指向原来的 R2 桶。
5. 回退时可将管理域切回保留的 v1 只读站点。v2 的收藏、标签调整、密钥和排序不会回写旧配置。需要持久保留这些数据时请备份 D1。

**后续更新**使用 `npm run deploy:upgrade`，它会读取本地绑定和 Secrets，执行构建、D1 迁移和发布。如果第一次配置意外中断，先检查已创建的资源与本地配置，补齐 `DB.database_id` 和 `IMAGES.bucket_name` 后再运行更新命令。不要重复创建生产资源。

## 全新部署

全新安装默认使用私有 R2 桶。图片上传后可通过站点的 `/file/<对象键>` 公开查看。管理页和 API 密钥受登录保护，请勿上传需要保密的内容。

### Cloudflare 部署按钮

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Songwo/ZensImageBed/tree/4de9713d73748ebc45639b566eff3fe1df27efd6)

使用包含 v2 代码的公开 GitHub 仓库作为 [Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/) 模板。选择一个新的 Worker 名称和新的 `IMAGES`、`DB` 资源，确认以下配置后发布。

- 设置独立的 `ADMIN_PASSWORD` 与至少 32 个字符的随机 `SESSION_SECRET`。可在本机运行 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成后者。
- 构建命令为 `npm run build`，部署命令为 `npm run deploy`。部署脚本按绑定名 `DB` 运行远程迁移，随后发布静态资源与 Worker。
- 生产环境建议在正式上传前先配置稳定域名。可设置 `PUBLIC_BASE_URL=https://photos.example.com` 将默认 `/file/` 链接固定在该域名。若指定 `R2_PUBLIC_DOMAIN`，则优先生成直连 R2 的图片地址。
- Workers Builds 会在连接的仓库写入实际资源标识。后续修改请保留这些绑定，避免覆盖成空白模板。
- 如果控制台无法读取固定版本，或项目名称、构建命令与上面不符，使用下一节的本地部署命令。

### 本地一条命令发布

先安装 Node.js 24，运行 `npm ci` 并通过 `npx wrangler login` 选择账户。执行 `npm run setup -- --plan` 可离线查看计划。准备好后运行以下命令，脚本会新建 R2、D1 和 Worker，生成生产凭据并完成发布。

```sh
npm run setup
```

已有图片的用户请使用上面的[旧站升级命令](#从旧版升级)，避免新建空桶。

## 本地运行

```sh
npm ci
node -e "const key=()=>require('node:crypto').randomBytes(24).toString('hex');require('node:fs').writeFileSync('.dev.vars','ADMIN_PASSWORD='+key()+'\nSESSION_SECRET='+key()+'\n',{flag:'wx'})"
npm run dev
```

也可以复制 `.dev.vars.example` 为 `.dev.vars` 后自行填写。打开 Wrangler 显示的本地地址，使用本地文件中的管理员密码登录。运行时仅使用本地模拟的 R2、D1。修改界面后重新构建静态资源。

| 命令 | 用途 |
| --- | --- |
| `npm run verify` | ESLint、前后端类型检查、自动化测试、生产构建和 Wrangler 部署预检，无远程发布 |
| `npm test` | 在 Miniflare 中验证旧 API、授权、迁移、分页、排序、删除、恢复和图片处理 |
| `npm run db:local` | 只更新本地 D1 |
| `npm start` | 使用已有的 `out` 目录运行本地 Worker |
| `npm run check:worker` | 对已构建的应用执行 Wrangler dry-run |

## API

原第三方接口为 `POST /api/upload/direct`。使用 `Authorization: Bearer <API_KEY>` 和 `multipart/form-data`。必填字段为 `file`，可选字段为 `folder` 和逗号分隔的 `tags`。在「API 密钥」页面创建密钥时请立即保存，之后只展示前缀。静态密钥独立于动态列表。

```sh
curl -H "Authorization: Bearer $API_KEY" \
  -F "file=@cover.png" -F "folder=posts" -F "tags=blog,cover" \
  https://your-admin.example.com/api/upload/direct
```

```json
{
  "key": "2026-01-02/posts/uuid-cover.png",
  "url": "https://img.example.com/2026-01-02/posts/uuid-cover.png",
  "filename": "cover.png",
  "size": 15580,
  "remaining": 9
}
```

[Java、Spring Boot、Python 和 curl 旧版调用示例](docs/clients.md)

- 新上传限 JPG / JPEG、PNG、GIF、WebP、AVIF。默认单张 10 MiB，每批 20 张。服务端核对扩展名、内容类型、文件特征、实际字节数和图片尺寸。拒绝超出 1.2 亿像素的图片。旧桶中其他格式的既有直链仍由原域提供。
- API 每把密钥每分钟最多 10 次尝试，登录与签名另行限流。收到 `429` 时参考 `Retry-After`。错误响应保留 `message`。跨域浏览器调用需要配置 `API_ALLOWED_ORIGINS`，例如 `https://blog.example.com,https://editor.example.com`。后端程序和同源请求无需配置。
- 老网页仍可向 `POST /api/upload/presign` 提交 `{ "files": [{ "filename": "a.png", "contentType": "image/png", "size": 123 }] }`。对返回的各个 `signedUrl` 使用原样的 `signedHeaders` 执行 PUT。默认由 Worker 接收并校验，成功后直接可用。不要依赖签名 URL 的域名或手动拼接图片链接。
- 登录、退出、图片分页、分组排序和密钥管理继续使用 `/api/auth/login`、`/api/auth/logout`、`/api/images`、`/api/images/order` 和 `/api/apikeys`。排序后端标识更新为 `d1`。分页游标应使用当前响应返回的 `nextCursor`。
- 为兼容旧客户端，`POST /api/images/delete` 仍会**永久删除**已收录图片。新版界面默认先用 `PATCH /api/images` 移入回收站，其间本站 `/file/` 停止提供该图。直连 R2 的外链或已有 CDN 缓存仍可能有效。目录调整只改 D1 分类，原对象键保持不变。

## 可选配置

| 配置 | 用途 |
| --- | --- |
| `MAX_FILE_SIZE` / `MAX_FILES_PER_UPLOAD` | 每张字节数与每批数量，硬上限分别为 25 MiB 和 50 张 |
| `IMAGE_TRANSFORMS=true` | 在已启用 [Cloudflare 图片转换](https://developers.cloudflare.com/images/optimization/transformations/) 的自定义图片域上尝试缩略图，加载失败回退原图。默认懒加载原图 |
| `STAGING` | 可选的第二个 R2 绑定，用于网页直传。必须是独立的私有暂存桶，不能与 `IMAGES` 共用 |
| `STAGING_BUCKET_NAME` / `R2_ACCOUNT_ID` | 私有暂存桶的名称和账户 ID |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | 只授权暂存桶的 S3 凭据，作为 Worker Secrets 提供 |

暂存模式需要以上全部配置。为暂存桶配置只允许管理站域名、PUT 方法与 `Content-Type` 的 [CORS 规则](https://developers.cloudflare.com/r2/buckets/cors/)，设置生命周期规则清理中断的上传。新版网页会请求 `preferR2: true`，先 PUT 到暂存桶，再调用 `POST /api/upload/complete`。校验成功后才会写入原图桶。默认安装无需 S3 凭据和桶跨域规则。

D1 与 R2 属于两个独立服务。若 R2 写入完成后 D1 暂时不可用，可在「存储与迁移」重新导入图片补齐索引。修改过的目录、标签、回收站标记、收藏与排序以 D1 为准，请单独备份。
