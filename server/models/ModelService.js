// Stores which provider and model each agent runs on (the Admin panel edits it),
// and tells the runtime how to reach the chosen provider. API keys are not kept here:
// they live in .env and the server reads them when a task runs. The browser only ever
// sees which providers HAVE a key, never the key.
import { join } from 'node:path';
import { readJsonFile, writeJsonFile } from '../jsonFiles.js';
import { PROVIDERS, defaultModelSettings, providerKeyPresence, resolveProvider, validateModelSettings } from '../../shared/modelSettings.js';

const SETTINGS_FILE = 'model-settings.json';

export class ModelService {
  /**
   * @param {{ dir:string, env?:object, onChange?:()=>void, fetch?:typeof fetch, log?:Console }} o
   */
  constructor({ dir, env = process.env, onChange = () => {}, fetch = globalThis.fetch, log = console } = {}) {
    this.dir = dir;
    this.env = env;
    this.onChange = onChange;
    this.fetch = fetch;
    this.log = log;
    const saved = dir ? readJsonFile(join(dir, SETTINGS_FILE), { log, tag: 'models' }) : null;
    const checked = saved ? validateModelSettings(saved) : null;
    if (checked?.errors.length) log.warn(`[models] saved settings ignored: ${checked.errors.join('; ')}`);
    this.settings = checked?.settings ?? defaultModelSettings();
  }

  /** Override for one agent, or null (= its own Claude default). */
  get(agentId) { return this.settings.overrides[agentId] ?? null; }

  /** How to run an agent now: provider name, model, and the env to inject (or null). */
  resolve(agentId) { return resolveProvider(this.get(agentId), this.env); }

  save(raw) {
    const { settings, errors } = validateModelSettings(raw);
    if (!settings) return { ok: false, error: errors.join('; ') };
    this.settings = settings;
    if (this.dir) writeJsonFile(join(this.dir, SETTINGS_FILE), settings);
    this.onChange();
    return { ok: true };
  }

  /** What the Admin panel needs: the choices, provider catalogue and which keys exist. */
  snapshot() {
    const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, {
      name: p.name, about: p.about, models: p.models, freeModel: Boolean(p.freeModel),
      local: Boolean(p.local), keyEnv: p.keyEnv, defaultHost: p.local ? p.baseUrl : null,
    }]));
    return { overrides: this.settings.overrides, providers, keys: providerKeyPresence(this.env) };
  }

  /** Model names from a local Ollama (host/api/tags), for the Admin dropdown. */
  async ollamaModels(host) {
    const base = (host || PROVIDERS.ollama.baseUrl).replace(/\/+$/, '');
    try {
      const res = await this.fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return { ok: false, error: `Ollama answered ${res.status}` };
      const data = await res.json();
      return { ok: true, models: (data.models ?? []).map((m) => m.name).filter(Boolean) };
    } catch (err) {
      return { ok: false, error: `Can't reach Ollama at ${base}: ${err.message}` };
    }
  }
}
