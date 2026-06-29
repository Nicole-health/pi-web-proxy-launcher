import net from "node:net";
import tls from "node:tls";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const projectRoot = path.resolve(process.cwd());
const configPath = path.join(projectRoot, "pi-web-proxy.config.json");
const defaultTarget = process.argv[2] || "https://api.openai.com/v1/models";
const timeoutMs = 8000;

function loadConfig() {
  if (!fs.existsSync(configPath)) {
    throw new Error("Missing pi-web-proxy.config.json");
  }
  return JSON.parse(fs.readFileSync(configPath, "utf8"));
}

function normalizeProxyUrl(value) {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `http://${value}`;
}

function getPort(url) {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" ? 443 : 80;
}

function splitNoProxyPort(entry) {
  const lastColon = entry.lastIndexOf(":");
  if (lastColon <= 0 || entry.includes("::")) return [entry, ""];
  return [entry.slice(0, lastColon), entry.slice(lastColon + 1)];
}

function matchesNoProxyEntry(host, port, entry) {
  if (entry === "*") return true;
  const [pattern, entryPort] = splitNoProxyPort(entry);
  if (entryPort && entryPort !== String(port)) return false;
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1));
  if (pattern.startsWith(".")) return host === pattern.slice(1) || host.endsWith(pattern);
  return host === pattern || host.endsWith(`.${pattern}`);
}

function matchesNoProxy(hostname, port, bypass) {
  return String(bypass || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => matchesNoProxyEntry(hostname.toLowerCase(), port, entry));
}

function proxyAuthHeader(proxy) {
  if (!proxy.username) return "";
  const auth = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return `Proxy-Authorization: Basic ${Buffer.from(auth).toString("base64")}\r\n`;
}

function connectProxySocket(proxy) {
  const host = proxy.hostname;
  const port = getPort(proxy);

  return new Promise((resolve, reject) => {
    const socket = proxy.protocol === "https:"
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });

    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("连接代理超时"));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("error", onError);
      socket.off("connect", onConnect);
      socket.off("secureConnect", onConnect);
    };

    const onConnect = () => {
      cleanup();
      resolve(socket);
    };

    const onError = (error) => {
      cleanup();
      reject(error);
    };

    socket.once("error", onError);
    if (proxy.protocol === "https:") {
      socket.once("secureConnect", onConnect);
    } else {
      socket.once("connect", onConnect);
    }
  });
}

function readHttpHead(socket) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("等待响应超时"));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("end", onEnd);
    };

    const onData = (chunk) => {
      buffer += chunk.toString("latin1");
      const headEnd = buffer.indexOf("\r\n\r\n");
      if (headEnd < 0) return;
      const statusLine = buffer.slice(0, buffer.indexOf("\r\n"));
      const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/.exec(statusLine);
      cleanup();
      if (!match) {
        reject(new Error("代理返回了无效的 HTTP 响应"));
        return;
      }
      resolve({ statusCode: Number(match[1]) });
    };

    const onError = (error) => {
      cleanup();
      reject(error);
    };

    const onEnd = () => {
      cleanup();
      reject(new Error("连接在返回响应前关闭"));
    };

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("end", onEnd);
  });
}

function upgradeToTls(socket, servername) {
  return new Promise((resolve, reject) => {
    const secureSocket = tls.connect({ socket, servername });
    const timer = setTimeout(() => {
      secureSocket.destroy();
      reject(new Error("TLS 握手超时"));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      secureSocket.off("error", onError);
      secureSocket.off("secureConnect", onConnect);
    };

    const onConnect = () => {
      cleanup();
      resolve(secureSocket);
    };

    const onError = (error) => {
      cleanup();
      reject(error);
    };

    secureSocket.once("secureConnect", onConnect);
    secureSocket.once("error", onError);
  });
}

function buildOriginGetRequest(target) {
  const requestPath = `${target.pathname || "/"}${target.search}`;
  return (
    `GET ${requestPath} HTTP/1.1\r\n` +
    `Host: ${target.host}\r\n` +
    "User-Agent: pi-web-proxy-launcher-test\r\n" +
    "Connection: close\r\n\r\n"
  );
}

function buildProxyGetRequest(target, proxy) {
  return (
    `GET ${target.href} HTTP/1.1\r\n` +
    `Host: ${target.host}\r\n` +
    "User-Agent: pi-web-proxy-launcher-test\r\n" +
    proxyAuthHeader(proxy) +
    "Connection: close\r\n\r\n"
  );
}

async function requestThroughProxy(proxy, target) {
  if (target.protocol === "http:") {
    const socket = await connectProxySocket(proxy);
    try {
      socket.write(buildProxyGetRequest(target, proxy));
      return await readHttpHead(socket);
    } finally {
      socket.destroy();
    }
  }

  const socket = await connectProxySocket(proxy);
  const authority = `${target.hostname}:${getPort(target)}`;

  try {
    socket.write(
      `CONNECT ${authority} HTTP/1.1\r\n` +
      `Host: ${authority}\r\n` +
      "Proxy-Connection: Keep-Alive\r\n" +
      proxyAuthHeader(proxy) +
      "\r\n"
    );

    const connectHead = await readHttpHead(socket);
    if (connectHead.statusCode !== 200) {
      throw new Error(`代理 CONNECT 返回 HTTP ${connectHead.statusCode}`);
    }

    const secureSocket = await upgradeToTls(socket, target.hostname);
    try {
      secureSocket.write(buildOriginGetRequest(target));
      return await readHttpHead(secureSocket);
    } finally {
      secureSocket.destroy();
    }
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

async function main() {
  const startedAt = Date.now();
  const config = loadConfig();
  const proxyEnabled = Boolean(config.proxy?.enabled);
  const proxyValue = String(config.proxy?.url ?? "").trim();
  const bypass = String(config.proxy?.noProxy ?? "").trim();
  const target = new URL(defaultTarget);

  if (!proxyEnabled) {
    throw new Error("配置中 proxy.enabled=false，请先启用代理");
  }

  if (!proxyValue) {
    throw new Error("配置中 proxy.url 为空");
  }

  if (matchesNoProxy(target.hostname, getPort(target), bypass)) {
    throw new Error(`目标 ${target.host} 命中 noProxy: ${bypass}`);
  }

  const proxy = new URL(normalizeProxyUrl(proxyValue));
  const result = await requestThroughProxy(proxy, target);
  const elapsed = Date.now() - startedAt;

  console.log(`[proxy-test] target: ${target.href}`);
  console.log(`[proxy-test] proxy: ${proxy.href}`);
  console.log(`[proxy-test] status: ${result.statusCode}`);
  console.log(`[proxy-test] elapsedMs: ${elapsed}`);
}

main().catch((error) => {
  console.error(`[proxy-test] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
