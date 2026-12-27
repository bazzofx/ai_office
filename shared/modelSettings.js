// Per-agent model provider for the agents that run on the Claude runtime.
//
// Every office agent runs on the Claude Agent SDK, which speaks Anthropic's Messages
// API. A "provider" is just a different Anthropic-compatible endpoint: a base URL, an
// API key or token, and a model id, injected into that agent's task. So an agent keeps
// every office tool, skill, approval and MCP server whatever provider it runs on — only
// the model behind it changes.
//
// Pure and dependency-free: shared by the server (which enforces it) and the Admin
// panel (which edits it). API keys are NEVER stored here or sent to the browser — the
// server reads them from .env by each provider's `keyEnv`.

/**
 * Each provider says how to reach it the Anthropic way:
 * - baseUrl   -> ANTHROPIC_BASE_URL (Claude Code appends /v1/messages, so no /v1 here)
 * - keyEnv    -> the .env variable the server reads the key from (null = no key)
 * - tokenVia  -> which env var carries the key/token (ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN)
 * - emptyApiKey -> also set ANTHROPIC_API_KEY="" (or Claude Code falls back to its own auth)
 * - models    -> suggestions for the dropdown; freeModel means any id is allowed
 * - local     -> runs on the user's machine (Ollama); host is editable, no key
 */
export const PROVIDERS = Object.freeze({
  claude: {
    name: 'Claude (Anthropic)',
    about: 'The default. Uses ANTHROPIC_API_KEY, or your signed-in Claude Code.',
    baseUrl: null, keyEnv: null, tokenVia: null, emptyApiKey: false,
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
    freeModel: false, local: false,
  },
  deepseek: {
    name: 'DeepSeek',
    about: "DeepSeek's Anthropic-compatible endpoint. Needs DEEPSEEK_API_KEY in .env.",
    baseUrl: 'https://api.deepseek.com/anthropic',
    keyEnv: 'DEEPSEEK_API_KEY', tokenVia: 'ANTHROPIC_API_KEY', emptyApiKey: false,
    models: ['deepseek-v4-pro', 'deepseek-flash'],
    freeModel: false, local: false,
  },
  openrouter: {
    name: 'OpenRouter',
    about: 'Any model on OpenRouter. Needs OPENROUTER_API_KEY in .env.',
    baseUrl: 'https://openrouter.ai/api', // no /v1: the SDK adds /v1/messages itself
    keyEnv: 'OPENROUTER_API_KEY', tokenVia: 'ANTHROPIC_AUTH_TOKEN', emptyApiKey: true,
    models: ['anthropic/claude-sonnet-5.5', 'deepseek/deepseek-chat', 'qwen/qwen3-coder', 'meta-llama/llama-3.3-70b-instruct'],
    freeModel: true, local: false,
  },
  ollama: {
    name: 'Ollama (local)',
    about: 'A model running locally in Ollama 0.14+. No key; set the model name.',
    baseUrl: 'http://localhost:11434', // overridable per setting (host)
    keyEnv: null, token: 'ollama', tokenVia: 'ANTHROPIC_AUTH_TOKEN', emptyApiKey: true,
    models: [],
    freeModel: true, local: true,
  },
});

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDERS));
const HTTP_URL = /^https?:\/\/[^\s/]+(:\d+)?(\/\S*)?$/;

export const defaultModelSettings = () => ({ overrides: {} }); // agentId -> { provider, model, host? }

/** True when the override just means "use the agent's own Claude default". */
export const isDefault = (o) => !o || !o.provider || o.provider === 'claude';

/**
 * Environment and model for one override, or why it can't run.
 * @param {{provider:string, model?:string, host?:string}|null} override
 * @param {Record<string,string>} env  process.env (read-only; keys taken from here)
 * @returns {{ ok:true, provider:string, name:string, model:string|null, env:object|null }
 *          | { ok:false, reason:string }}
 */
export function resolveProvider(override, env = {}) {
  if (isDefault(override)) {
    // Claude default, or an explicit Claude model override.
    return { ok: true, provider: 'claude', name: PROVIDERS.claude.name, model: override?.model ?? null, env: null };
  }
  const p = PROVIDERS[override.provider];
  if (!p) return { ok: false, reason: `unknown provider "${override.provider}"` };
  const model = override.model || p.models[0];
  if (!model) return { ok: false, reason: `${p.name} needs a model name` };
  const token = p.local ? p.token : env[p.keyEnv];
  if (!p.local && !token) return { ok: false, reason: `${p.name} needs ${p.keyEnv} in .env, then restart the agent server` };
  const base = (p.local && override.host) ? override.host : p.baseUrl;
  const patch = { ANTHROPIC_BASE_URL: base, [p.tokenVia]: token };
  if (p.emptyApiKey) patch.ANTHROPIC_API_KEY = ''; // or Claude Code uses its own Anthropic auth
  return { ok: true, provider: override.provider, name: p.name, model, env: patch };
}

/**
 * Validate the whole settings object (server-side gate for what the Admin panel sends).
 * @returns {{ settings:object|null, errors:string[] }}
 */
export function validateModelSettings(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { settings: null, errors: ['settings must be an object'] };
  const rawOverrides = raw.overrides ?? {};
  if (typeof rawOverrides !== 'object' || Array.isArray(rawOverrides)) {
    return { settings: null, errors: ['"overrides" must be an object of agentId -> provider choice'] };
  }
  const overrides = {};
  for (const [agentId, o] of Object.entries(rawOverrides)) {
    const where = `${agentId}:`;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(agentId)) { errors.push(`${where} not a valid agent id`); continue; }
    if (!o || typeof o !== 'object') { errors.push(`${where} must be an object`); continue; }
    if (!PROVIDER_IDS.includes(o.provider)) { errors.push(`${where} provider must be one of ${PROVIDER_IDS.join(', ')}`); continue; }
    const p = PROVIDERS[o.provider];
    const entry = { provider: o.provider };
    const model = typeof o.model === 'string' ? o.model.trim() : '';
    if (o.provider !== 'claude' && !model) { errors.push(`${where} ${p.name} needs a model`); continue; }
    if (model) {
      if (model.length > 120) { errors.push(`${where} model name is too long`); continue; }
      entry.model = model;
    }
    if (p.local && o.host !== undefined && o.host !== '') {
      const host = String(o.host).trim().replace(/\/+$/, '');
      if (!HTTP_URL.test(host)) { errors.push(`${where} host must be an http(s) URL`); continue; }
      entry.host = host;
    }
    overrides[agentId] = entry;
  }
  if (errors.length) return { settings: null, errors };
  return { settings: { overrides }, errors: [] };
}

/** Which providers have a key in .env (booleans only — never the key itself). */
export function providerKeyPresence(env = {}) {
  const out = {};
  for (const [id, p] of Object.entries(PROVIDERS)) if (p.keyEnv) out[id] = Boolean(env[p.keyEnv]);
  return out;
}
