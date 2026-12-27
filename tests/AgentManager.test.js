import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus.js';
import { AgentManager } from '../src/agents/AgentManager.js';
import { loadAgentConfigs, validateAgentConfig } from '../src/agents/AgentConfig.js';
import { buildRoster } from '../server/agents/roster.js';

const roster = () => buildRoster().roster;

function setup() {
  const bus = new EventBus();
  const events = [];
  for (const e of ['agents:registered', 'agent:updated', 'agent:activity']) bus.on(e, (p) => events.push([e, p]));
  const manager = new AgentManager(bus, () => 0);
  manager.register(loadAgentConfigs(roster()));
  return { manager, events };
}

describe('AgentConfig', () => {
  it('accepts the roster built from agents/', () => {
    expect(loadAgentConfigs(roster()).map((a) => a.id)).toEqual(['goku', 'bulma', 'elliot', 'laboon']);
  });

  it('rejects incomplete entries and skips disabled / duplicate ones', () => {
    expect(validateAgentConfig({ id: 'x' }).errors.length).toBeGreaterThan(0);
    const warnings = [];
    const base = { name: 'A', role: 'R', character: 'goku' };
    const list = loadAgentConfigs(
      [{ id: 'a', ...base }, { id: 'a', ...base }, { id: 'b', ...base, enabled: false }, { id: 'Bad Id', ...base }],
      (w) => warnings.push(w),
    );
    expect(list.map((a) => a.id)).toEqual(['a']);
    expect(warnings).toHaveLength(2);
  });
});

describe('AgentManager', () => {
  it('emits updates only when something changed', () => {
    const { manager, events } = setup();
    events.length = 0;
    manager.update('goku', { state: 'idle', room: null });
    expect(events).toHaveLength(0);
    manager.update('goku', { state: 'walking' });
    manager.update('goku', { state: 'walking' });
    expect(events.filter(([e]) => e === 'agent:updated')).toHaveLength(1);
  });

  it('logs room changes, actions and arrivals', () => {
    const { manager, events } = setup();
    manager.update('goku', { room: { id: 'gym', name: 'Gym' } });
    manager.update('goku', { state: 'charging', place: 'Gym' });
    const texts = events.filter(([e]) => e === 'agent:activity').map(([, p]) => p.text);
    expect(texts).toEqual(['entered Gym', 'is powering up', 'arrived at Gym']);
    expect(manager.get('goku').history).toHaveLength(3);
  });
});
