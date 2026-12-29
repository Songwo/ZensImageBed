import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const { values } = parseArgs({
  options: {
    bucket: { type: "string" },
    domain: { type: "string" },
    plan: { type: "boolean" },
  },
});
const configPath = "wrangler.local.jsonc";
const secretsPath = ".env.production.json";
const wrangler = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);
const run = (...args) =>
  execFileSync(process.execPath, args, { stdio: "inherit" });
const cf = (...args) => run(wrangler, ...args, "--config", configPath);
function readConfig(file) {
  const { config, error } = ts.parseConfigFileTextToJson(
    file,
    readFileSync(file, "utf8"),
  );
  if (error) throw Error("无法解析 " + file);
  return config;
}
function check(input, msg) {
  if (!input) throw Error(msg);
}

function main() {
  const existing = values.bucket !== undefined || values.domain !== undefined;
  if (existing) {
    check(
      /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(values.bucket || ""),
      "升级时请通过 --bucket 指定旧 R2 桶名",
    );
    const url = URL.parse(values.domain || "");
    check(
      url &&
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
      "升级时请通过 --domain 指定原图片域名，含 https://",
    );
  }
  const config = readConfig("wrangler.jsonc");
  // A unique Worker and D1 prevent overwriting the old service when staging v2.
  const name = config.name + "-" + randomBytes(4).toString("hex");
  const bucket = existing ? values.bucket : name + "-images";
  const db = name + "-index";
  config.name = name;
  config.r2_buckets = [{ binding: "IMAGES", bucket_name: bucket }];
  if (existing)
    config.vars.R2_PUBLIC_DOMAIN = values.domain.replace(/\/+$/, "");
  console.log(
    "新 Worker",
    name,
    "\n新 D1",
    db,
    "\n" + (existing ? "沿用 R2" : "新 R2"),
    bucket,
    "\n图片地址",
    config.vars.R2_PUBLIC_DOMAIN || "本站 /file/",
  );
  if (values.plan) {
    console.log("仅预览，不写配置，不连接 Cloudflare。");
    return;
  }
  check(
    !existsSync(configPath),
    "已有本地部署配置。请检查 wrangler.local.jsonc，更新时使用 npm run deploy:upgrade。",
  );
  if (existsSync(secretsPath)) {
    const secrets = JSON.parse(readFileSync(secretsPath, "utf8"));
    check(
      typeof secrets.ADMIN_PASSWORD === "string" &&
        secrets.ADMIN_PASSWORD.length > 0 &&
        typeof secrets.SESSION_SECRET === "string" &&
        secrets.SESSION_SECRET.length >= 32,
      "请检查 .env.production.json 中的管理员密码和至少 32 位的独立签名密钥",
    );
  }
  check(process.env.npm_execpath, "请通过 npm run setup 运行部署");
  run(process.env.npm_execpath, "run", "build");
  // Never read .dev.vars as production credentials.
  if (!existsSync(secretsPath)) {
    writeFileSync(
      secretsPath,
      JSON.stringify(
        {
          ADMIN_PASSWORD: randomBytes(18).toString("base64url"),
          SESSION_SECRET: randomBytes(32).toString("hex"),
        },
        null,
        2,
      ) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    console.log("已生成独立的生产凭据，请在本机妥善保存 " + secretsPath);
  }
  delete config.d1_databases;
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", {
    flag: "wx",
  });
  // All provisioning happens under Wrangler's authenticated account. No changes to
  // DNS, public access, CORS, or legacy objects are part of this command.
  if (existing) cf("r2", "bucket", "info", bucket);
  else cf("r2", "bucket", "create", bucket, "--no-update-config");
  cf(
    "d1",
    "create",
    db,
    "--binding",
    "DB",
    "--update-config",
    "--no-use-remote",
  );
  check(
    readConfig(configPath).d1_databases?.some(
      (item) =>
        item.binding === "DB" && item.database_id && item.database_name === db,
    ),
    "未找到新 D1 的 ID，请根据 Wrangler 输出核对 " + configPath,
  );
  cf("d1", "migrations", "apply", "DB", "--remote");
  cf("deploy", "--keep-vars", "--secrets-file", secretsPath);
  console.log(
    "请从 " +
      secretsPath +
      " 读取管理员密码，保管好该文件和 " +
      configPath +
      "。",
  );
  if (existing)
    console.log(
      "登录后进入「存储与迁移」建立索引。验证外链和 API 后再切换管理域名。",
    );
}

try {
  main();
} catch (error) {
  console.error(error.message);
  if (existsSync(configPath))
    console.error(
      "请保留已有资源和本地配置。核对已完成的步骤，补齐绑定后执行 npm run deploy:upgrade。",
    );
  process.exitCode = 1;
}
