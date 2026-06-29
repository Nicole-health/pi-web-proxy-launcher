"use strict";

const path = require("node:path");
const fs = require("node:fs");

const proxyUrl = process.env.PI_WEB_PROXY_URL || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;

if (!proxyUrl) {
  return;
}

function resolveUndiciModule() {
  const roots = [process.cwd(), path.resolve(__dirname, "..")];
  const candidates = [];

  for (const root of roots) {
    candidates.push(
      path.join(root, "node_modules", "undici"),
      path.join(root, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules", "undici"),
      path.join(root, "node_modules", "@agegr", "pi-web", "node_modules", "@earendil-works", "pi-coding-agent", "node_modules", "undici")
    );
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return path.join(candidate, "index.js");
    }
  }

  return require.resolve("undici", { paths: [process.cwd(), __dirname] });
}

try {
  const undiciPath = resolveUndiciModule();
  const { EnvHttpProxyAgent, ProxyAgent, setGlobalDispatcher } = require(undiciPath);
  const dispatcher = typeof EnvHttpProxyAgent === "function"
    ? new EnvHttpProxyAgent()
    : new ProxyAgent(proxyUrl);
  setGlobalDispatcher(dispatcher);
  process.stderr.write(`[pi-web-proxy-launcher] undici proxy enabled: ${proxyUrl}\n`);
} catch (error) {
  process.stderr.write(`[pi-web-proxy-launcher] undici proxy bootstrap failed: ${error?.message || String(error)}\n`);
}
