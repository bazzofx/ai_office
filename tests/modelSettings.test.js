import { describe, expect, it } from 'vitest';
import {
  PROVIDER_IDS, defaultModelSettings, isDefault, providerKeyPresence, resolveProvider, validateModelSettings,
} from '../shared/modelSettings.js';

describe('resolveProvider', () => {
  const env = { ANTHROPIC_API_KEY: 'sk-claude', DEEPSEEK_API_KEY: 'sk-deep', OPENROUTER_API_KEY: 'sk-or' };

  it('leaves Claude agents on their own default', () => {
    expect(resolveProvider(null, env)).toMatchObject({ ok: true, provider: 'claude', model: null, env: null });
    expect(resolveProvider({ provider: 'claude', model: 'claude-haiku-5-5' }, env))
      .toMatchObject({ ok: true, provider: 'claude', model: 'claude-haiku-5-5', env: null });
  });

  it('points the SDK at DeepSeek via ANTHROPIC_API_KEY (no empty key)', () => {
    const r = resolveProvider({ provider: 'deepseek', model: 'deepseek-v4-pro' }, env);
    expect(r).toMatchObject({ ok: true, model: 'deepseek-v4-pro' });
    expect(r.env).toEqual({ ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic', ANTHROPIC_API_KEY: 'sk-deep' });
  });

  it('points at OpenRouter via ANTHROPIC_AUTH_TOKEN and empties ANTHROPIC_API_KEY', () => {
    const r = resolveProvider({ provider: 'openrouter', model: 'qwen/qwen3-coder' }, env);
    expect(r.env).toEqual({
      ANTHROPIC_BASE_URL: 'https://openrouter.ai/api', // no /v1
      ANTHROPIC_AUTH_TOKEN: 'sk-or',
      ANTHROPIC_API_KEY: '',
    });
  });

  it('runs Ollama locally with no key and an editable host', () => {
    const r = resolveProvider({ provider: 'ollama', model: 'gemma4', host: 'http://127.0.0.1:11500' }, {});
    expect(r).toMatchObject({ ok: true, model: 'gemma4' });
    expect(r.env).toEqual({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:11500', ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '' });
  });

  it('refuses a provider whose key is missing from .env', () => {
    expect(resolveProvider({ provider: 'deepseek', model: 'deepseek-flash' }, {}))
      .toMatchObject({ ok: false, reason: expect.stringContaining('DEEPSEEK_API_KEY') });
    expect(resolveProvider({ provider: 'nope', model: 'x' }, env)).toMatchObject({ ok: false });
  });
});

describe('validateModelSettings', () => {
  it('accepts a clean per-agent override and trims the host', () => {
    const { settings, errors } = validateModelSettings({
      overrides: { elliot: { provider: 'ollama', model: 'gemma4', host: 'http://localhost:11434/' } },
    });
    expect(errors).toEqual([]);
    expect(settings.overrides.elliot).toEqual({ provider: 'ollama', model: 'gemma4', host: 'http://localhost:11434' });
  });

  it('requires a model for non-Claude providers and rejects junk', () => {
    expect(validateModelSettings({ overrides: { elliot: { provider: 'deepseek' } } }).errors[0]).toMatch(/needs a model/);
    expect(validateModelSettings({ overrides: { elliot: { provider: 'gpt', model: 'x' } } }).errors[0]).toMatch(/provider must be/);
    expect(validateModelSettings({ overrides: { 'Bad Id': { provider: 'ollama', model: 'x' } } }).errors[0]).toMatch(/valid agent id/);
    expect(validateModelSettings({ overrides: { elliot: { provider: 'ollama', model: 'x', host: 'not a url' } } }).errors[0]).toMatch(/host must be/);
  });

  it('allows a bare Claude override and defaults', () => {
    expect(validateModelSettings(defaultModelSettings()).settings).toEqual({ overrides: {} });
    expect(validateModelSettings({ overrides: { elliot: { provider: 'claude' } } }).settings.overrides.elliot).toEqual({ provider: 'claude' });
  });
});

describe('providerKeyPresence', () => {
  it('reports booleans only, never the key', () => {
    const p = providerKeyPresence({ DEEPSEEK_API_KEY: 'secret' });
    expect(p).toEqual({ deepseek: true, openrouter: false });
    expect(Object.values(p).every((v) => typeof v === 'boolean')).toBe(true);
  });
  it('isDefault and PROVIDER_IDS', () => {
    expect(isDefault(null)).toBe(true);
    expect(isDefault({ provider: 'ollama' })).toBe(false);
    expect(PROVIDER_IDS).toContain('ollama');
  });
});
