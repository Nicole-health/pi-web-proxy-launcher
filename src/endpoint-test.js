import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const projectRoot = path.resolve(process.cwd());
const configPath = path.join(projectRoot, "pi-web-proxy.config.json");
const proxyBootstrapPath = path.join(projectRoot, "src", "proxy-bootstrap.cjs");

function parseArgs(argv) {
  const result = {
    url: "",
    method: "GET",
    headers: {},
    body: "",
    bearer: "",
    timeoutMs: 20000
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--url" && next) {
      result.url = next;
      index += 1;
      continue;
    }
    if (arg === "--method" && next) {
      result.method = next.toUpperCase();
      index += 1;
      continue;
    }
    if (arg === "--header" && next) {
      const separator = next.indexOf(":");
      if (separator > 0) {
        const name = next.slice(0, separator).trim();
        const value = next.slice(separator + 1).trim();
        if (name) result.headers[name] = value;
      }
      index += 1;
      continue;
    }
    if (arg === "--bearer" && next) {
      result.bearer = next;
      index += 1;
      continue;
    }
    if (arg === "--body" && next) {
      result.body = next;
      index += 1;
      continue;
    }
    if (arg === "--body-file" && next) {
      result.body = fs.readFileSync(path.resolve(projectRoot, next), "utf8");
      index += 1;
      continue;
    }
    if (arg === "--timeout" && next) {
      result.timeoutMs = Number(next) || result.timeoutMs;
      index += 1;
    }
  }

  return result;
}

function loadConfig() {
  if (!fs.existsSync(configPath)) {
    throw new Error("Missing pi-web-proxy.config.json");
  }
  return JSON.parse(fs.readFileSync(configPath, "utf8"));
}

function buildProxyEnv(config) {
  const env = { ...process.env };
  const enabled = Boolean(config.proxy?.enabled);
  const proxyUrl = String(config.proxy?.url ?? "").trim();
  const noProxy = String(config.proxy?.noProxy ?? "").trim();

  if (!enabled || !proxyUrl) return env;

  env.HTTP_PROXY = proxyUrl;
  env.HTTPS_PROXY = proxyUrl;
  env.ALL_PROXY = proxyUrl;
  env.http_proxy = proxyUrl;
  env.https_proxy = proxyUrl;
  env.all_proxy = proxyUrl;
  env.NODE_USE_ENV_PROXY = "1";
  env.PI_WEB_PROXY_URL = proxyUrl;
  if (noProxy) {
    env.NO_PROXY = noProxy;
    env.no_proxy = noProxy;
  }
  const requireBootstrap = `--require=${proxyBootstrapPath}`;
  env.NODE_OPTIONS = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ${requireBootstrap}` : requireBootstrap;
  return env;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.url) {
    throw new Error("Usage: node ./src/endpoint-test.js --url <https://...> [--method POST] [--header 'Name: value'] [--bearer token] [--body '{...}']");
  }

  const config = loadConfig();
  const proxyEnv = buildProxyEnv(config);
  Object.assign(process.env, proxyEnv);
  await import(pathToFileURL(proxyBootstrapPath).href);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  const headers = { ...options.headers };
  if (options.bearer) {
    headers.Authorization = `Bearer ${options.bearer}`;
  }
  if (options.body && !headers["Content-Type"] && !headers["content-type"]) {
    headers["Content-Type"] = "application/json";
  }

  const startedAt = Date.now();

  try {
    const response = await fetch(options.url, {
      method: options.method,
      headers,
      body: options.body || undefined,
      signal: controller.signal
    });

    const text = await response.text();
    console.log(`[endpoint-test] url: ${options.url}`);
    console.log(`[endpoint-test] method: ${options.method}`);
    console.log(`[endpoint-test] status: ${response.status}`);
    console.log(`[endpoint-test] elapsedMs: ${Date.now() - startedAt}`);
    console.log("[endpoint-test] response-preview:");
    console.log(text.slice(0, 1000));
  } finally {
    clearTimeout(timer);
  }
}

main().catch((error) => {
  console.error(`[endpoint-test] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
