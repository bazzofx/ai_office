import { describe, expect, it } from 'vitest';
import { AGENT_EVENT_TYPES, agentEvent, validateAgentEvent } from '../shared/agentEvents.js';

describe('agent events', () => {
  it('accepts the seed example', () => {
    expect(validateAgentEvent({
      agent_id: 'goku',
      event: 'agent.thinking',
      timestamp: '2026-12-05T20:00:00Z',
      data: { task: 'Investigating suspicious activity' },
    })).toEqual({ ok: true, errors: [] });
  });

  it('knows every standard event type', () => {
    expect(AGENT_EVENT_TYPES).toHaveLength(12);
    for (const type of AGENT_EVENT_TYPES) {
      const data = { text: 'hi', tool: 'Read', message: 'boom' };
      expect(validateAgentEvent(agentEvent('goku', type, data)).ok, type).toBe(true);
    }
  });

  it('rejects malformed events', () => {
    expect(validateAgentEvent(null).ok).toBe(false);
    const bad = validateAgentEvent({ agent_id: 'Goku!', event: 'agent.dancing', timestamp: 'yesterday', data: [] });
    expect(bad.errors).toHaveLength(4);
    expect(validateAgentEvent(agentEvent('goku', 'agent.tool.started', {})).errors).toEqual(['"agent.tool.started" needs data.tool']);
  });
});
