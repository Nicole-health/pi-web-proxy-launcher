import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { AuthStorage } from "@earendil-works/pi-coding-agent";

const projectRoot = path.resolve(process.cwd());
const configPath = path.join(projectRoot, "pi-web-proxy.config.json");
const proxyBootstrapPath = path.join(projectRoot, "src", "proxy-bootstrap.cjs");
const providerId = "openai-codex";
const defaultModel = "gpt-5.4-mini";
const defaultBaseUrl = "https://chatgpt.com/backend-api";

function parseArgs(argv) {
  const result = {
    model: defaultModel,
    prompt: "Reply with OK only.",
    timeoutMs: 30000,
    baseUrl: defaultBaseUrl,
    stream: true
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--model" && next) {
      result.model = next;
      index += 1;
      continue;
    }
    if (arg === "--prompt" && next) {
      result.prompt = next;
      index += 1;
      continue;
    }
    if (arg === "--timeout" && next) {
      result.timeoutMs = Number(next) || result.timeoutMs;
      index += 1;
      continue;
    }
    if (arg === "--base-url" && next) {
      result.baseUrl = next;
      index += 1;
      continue;
    }
    if (arg === "--no-stream") {
      result.stream = false;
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

function formatTime(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "n/a";
  return new Date(value).toISOString();
}

function extractAccountId(token) {
  const parts = String(token).split(".");
  if (parts.length !== 3) {
    throw new Error("OAuth token is not a JWT");
  }

  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  const accountId = payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
  if (!accountId) {
    throw new Error("No chatgpt_account_id found in OAuth token");
  }
  return accountId;
}

function resolveCodexUrl(baseUrl) {
  const normalized = String(baseUrl || defaultBaseUrl).replace(/\/+$/, "");
  if (normalized.endsWith("/codex/responses")) return normalized;
  if (normalized.endsWith("/responses")) return normalized;
  return `${normalized}/codex/responses`;
}

function buildRequestBody(model, prompt, stream) {
  return {
    model,
    store: false,
    stream,
    instructions: "You are a helpful assistant.",
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: prompt
          }
        ]
      }
    ],
    text: { verbosity: "low" },
    include: ["reasoning.encrypted_content"],
    tool_choice: "auto",
    parallel_tool_calls: true
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const proxyEnv = buildProxyEnv(config);
  Object.assign(process.env, proxyEnv);
  await import(pathToFileURL(proxyBootstrapPath).href);

  const authStorage = AuthStorage.create();
  const authStatus = authStorage.getAuthStatus(providerId);
  const storedCredential = authStorage.get(providerId);

  console.log(`[codex-auth-test] provider: ${providerId}`);
  console.log(`[codex-auth-test] configured: ${authStatus.configured}`);
  console.log(`[codex-auth-test] source: ${authStatus.source ?? "none"}`);
  console.log(`[codex-auth-test] auth-file-provider-entry: ${storedCredential ? "present" : "missing"}`);

  if (storedCredential?.type === "oauth") {
    console.log(`[codex-auth-test] token-expires-at: ${formatTime(storedCredential.expires)}`);
    console.log(`[codex-auth-test] token-expired-now: ${Date.now() >= storedCredential.expires}`);
  }

  const keyStartedAt = Date.now();
  const apiKey = await authStorage.getApiKey(providerId, { includeFallback: false });
  const authErrors = authStorage.drainErrors();

  if (!apiKey) {
    console.log(`[codex-auth-test] getApiKey-elapsedMs: ${Date.now() - keyStartedAt}`);
    if (authErrors.length > 0) {
      for (const error of authErrors) {
        console.error(`[codex-auth-test] auth-error: ${error.message}`);
      }
    }
    throw new Error("Failed to obtain OpenAI Codex OAuth token from stored login");
  }

  console.log(`[codex-auth-test] getApiKey-elapsedMs: ${Date.now() - keyStartedAt}`);
  console.log(`[codex-auth-test] apiKey-length: ${apiKey.length}`);

  const accountId = extractAccountId(apiKey);
  const url = resolveCodexUrl(options.baseUrl);
  const body = buildRequestBody(options.model, options.prompt, options.stream);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "chatgpt-account-id": accountId,
        originator: "pi",
        "OpenAI-Beta": "responses=experimental",
        "User-Agent": `pi (${os.platform()} ${os.release()}; ${os.arch()})`,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    console.log(`[codex-auth-test] request-url: ${url}`);
    console.log(`[codex-auth-test] model: ${options.model}`);
    console.log(`[codex-auth-test] stream: ${options.stream}`);
    console.log(`[codex-auth-test] status: ${response.status}`);
    console.log(`[codex-auth-test] elapsedMs: ${Date.now() - startedAt}`);
    console.log("[codex-auth-test] response-preview:");
    if (!options.stream || !response.body) {
      const text = await response.text();
      console.log(text.slice(0, 1600));
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let preview = "";

    while (preview.length < 1600) {
      const { done, value } = await reader.read();
      if (done) break;
      preview += decoder.decode(value, { stream: true });
      if (preview.includes("\n\n")) break;
    }

    preview += decoder.decode();
    console.log(preview.slice(0, 1600));
  } finally {
    clearTimeout(timer);
  }
}

main().catch((error) => {
  console.error(`[codex-auth-test] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
