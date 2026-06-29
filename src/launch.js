import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const projectRoot = path.resolve(process.cwd());
const configPath = path.join(projectRoot, "pi-web-proxy.config.json");
const proxyBootstrapPath = path.join(projectRoot, "src", "proxy-bootstrap.cjs");

function loadConfig() {
  if (!fs.existsSync(configPath)) {
    return {
      proxy: {
        enabled: false,
        url: "",
        noProxy: "localhost,127.0.0.1"
      },
      piWeb: {
        packageSpec: "@agegr/pi-web@latest",
        extraArgs: []
      }
    };
  }

  const raw = fs.readFileSync(configPath, "utf8");
  return JSON.parse(raw);
}

function hasFlag(flag) {
  return process.argv.slice(2).includes(flag);
}

function buildProxyState(config) {
  const forceProxy = hasFlag("--proxy");
  const forceDirect = hasFlag("--direct");
  const enabled = forceDirect ? false : forceProxy ? true : Boolean(config.proxy?.enabled);
  const url = String(config.proxy?.url ?? "").trim();
  const noProxy = String(config.proxy?.noProxy ?? "localhost,127.0.0.1").trim();
  return { enabled, url, noProxy };
}

function buildCommand(config) {
  const extraArgs = Array.isArray(config.piWeb?.extraArgs) ? config.piWeb.extraArgs : [];
  const localBin = path.join(projectRoot, "node_modules", "@agegr", "pi-web", "bin", "pi-web.js");

  if (fs.existsSync(localBin)) {
    return {
      command: process.execPath,
      args: [localBin, ...extraArgs],
      shell: false,
      label: `${process.execPath} ${localBin}`
    };
  }

  const packageSpec = config.piWeb?.packageSpec || "@agegr/pi-web@latest";
  return {
    command: "npx",
    args: [packageSpec, ...extraArgs],
    shell: true,
    label: `npx ${packageSpec}`
  };
}

function buildEnv(proxyState) {
  const env = { ...process.env };

  if (!proxyState.enabled) {
    delete env.HTTP_PROXY;
    delete env.HTTPS_PROXY;
    delete env.ALL_PROXY;
    delete env.http_proxy;
    delete env.https_proxy;
    delete env.all_proxy;
    return env;
  }

  if (!proxyState.url) {
    throw new Error("Proxy is enabled, but `proxy.url` is empty.");
  }

  env.HTTP_PROXY = proxyState.url;
  env.HTTPS_PROXY = proxyState.url;
  env.ALL_PROXY = proxyState.url;
  env.http_proxy = proxyState.url;
  env.https_proxy = proxyState.url;
  env.all_proxy = proxyState.url;
  env.npm_config_proxy = proxyState.url;
  env.npm_config_https_proxy = proxyState.url;
  env.NODE_USE_ENV_PROXY = "1";
  env.PI_WEB_PROXY_URL = proxyState.url;

  if (proxyState.noProxy) {
    env.NO_PROXY = proxyState.noProxy;
    env.no_proxy = proxyState.noProxy;
    env.npm_config_noproxy = proxyState.noProxy;
  }

  const requireBootstrap = `--require=${proxyBootstrapPath}`;
  env.NODE_OPTIONS = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ${requireBootstrap}` : requireBootstrap;

  return env;
}

function main() {
  const config = loadConfig();
  const proxyState = buildProxyState(config);
  const invocation = buildCommand(config);
  const env = buildEnv(proxyState);

  const mode = proxyState.enabled ? `proxy ${proxyState.url}` : "direct";
  console.log(`[pi-web-proxy-launcher] starting in ${mode} mode`);
  console.log(`[pi-web-proxy-launcher] command: ${invocation.label}`);

  const child = spawn(invocation.command, invocation.args, {
    cwd: projectRoot,
    env,
    stdio: "inherit",
    shell: invocation.shell
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });

  child.on("error", (error) => {
    console.error("[pi-web-proxy-launcher] failed to start:", error.message);
    process.exit(1);
  });
}

main();
