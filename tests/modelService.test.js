import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelService } from '../server/models/ModelService.js';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hq-models-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ModelService', () => {
  it('saves, reloads from disk and resolves an override', () => {
    const env = { DEEPSEEK_API_KEY: 'SECRET123' };
    const a = new ModelService({ dir, env });
    expect(a.save({ overrides: { elliot: { provider: 'deepseek', model: 'deepseek-flash' } } })).toEqual({ ok: true });
    expect(a.resolve('elliot')).toMatchObject({ ok: true, model: 'deepseek-flash' });

    const b = new ModelService({ dir, env }); // fresh instance reads the saved file
    expect(b.get('elliot')).toEqual({ provider: 'deepseek', model: 'deepseek-flash' });
    expect(b.get('goku')).toBeNull();
  });

  it('keeps API keys server-side: the snapshot reports presence, never the value', () => {
    const svc = new ModelService({ dir, env: { DEEPSEEK_API_KEY: 'SECRET123' } });
    const snap = svc.snapshot();
    expect(snap.keys).toEqual({ deepseek: true, openrouter: false });
    expect(JSON.stringify(snap)).not.toContain('SECRET123');
    expect(snap.providers.ollama).toMatchObject({ local: true, freeModel: true });
  });

  it('rejects invalid settings and lists Ollama models through an injected fetch', async () => {
    const svc = new ModelService({
      dir, fetch: async () => ({ ok: true, json: async () => ({ models: [{ name: 'gemma4' }, { name: 'ornith:9b' }] }) }),
    });
    expect(svc.save({ overrides: { elliot: { provider: 'ollama' } } }).ok).toBe(false); // model missing
    expect(await svc.ollamaModels('http://localhost:11434')).toEqual({ ok: true, models: ['gemma4', 'ornith:9b'] });

    const down = new ModelService({ dir, fetch: async () => { throw new Error('ECONNREFUSED'); } });
    expect((await down.ollamaModels()).ok).toBe(false);
  });
});
