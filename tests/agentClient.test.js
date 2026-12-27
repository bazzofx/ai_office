import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus.js';
import { AgentManager } from '../src/agents/AgentManager.js';
import { activityFor, mountAgentStateManager } from '../src/agents/AgentStateManager.js';
import { AgentServerClient } from '../src/net/AgentServerClient.js';
import { portraitSource } from '../src/game/entities/portrait.js';
import { agentEvent } from '../shared/agentEvents.js';
import { readJson } from './helpers.js';

describe('AgentStateManager', () => {
  const setup = () => {
    const bus = new EventBus();
    const manager = new AgentManager(bus);
    manager.register([{ id: 'goku', name: 'Goku', state: 'idle', task: null }]);
    const commands = [];
    bus.on('agent:command', (c) => commands.push(c.value));
    mountAgentStateManager(bus, manager);
    const send = (type, data) => bus.emit('agent:event', agentEvent('goku', type, data));
    return { bus, manager, commands, send };
  };

  it('thinking shows the thinking sprite, tool work the working (power-up) one', () => {
    const { manager, commands, send } = setup();
    send('agent.started', { task: 'Check the logs' });
    send('agent.tool.started', { tool: 'Read', summary: 'auth.log' });
    send('agent.working', { tool: 'Read' });
    send('agent.thinking', {});
    send('agent.completed', { result: 'ok' });
    expect(commands).toEqual(['thinking', 'working', 'thinking', 'idle']);
    expect(manager.get('goku').task).toBeNull();
    expect(manager.get('goku').history.map((h) => h.text)).toEqual(
      ['task: Check the logs', 'took a new task', 'uses Read: auth.log', 'finished the task']);
  });

  it('errors keep the error state and log at error level', () => {
    const { manager, commands, send } = setup();
    send('agent.error', { message: 'no key' });
    expect(commands).toEqual(['error']);
    expect(manager.get('goku').history.at(-1)).toMatchObject({ text: 'no key', level: 'error' });
  });

  it('describes delegation and planning steps', () => {
    expect(activityFor({ event: 'agent.tool.started', data: { tool: 'Agent', kind: 'delegate', summary: 'Scan logs' } }).text)
      .toBe('delegated: Scan logs');
    expect(activityFor({ event: 'agent.tool.completed', data: { tool: 'Read', ok: true } })).toBeNull();
  });

  it('ignores agents that are not on the map', () => {
    const { commands, bus } = setup();
    bus.emit('agent:event', agentEvent('laboon', 'agent.thinking'));
    expect(commands).toEqual([]);
  });
});

describe('AgentServerClient', () => {
  class FakeSocket {
    static last = null;
    constructor(url) { this.url = url; this.sent = []; this.readyState = 0; FakeSocket.last = this; }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { this.readyState = 3; this.onclose?.(); }
    open() { this.readyState = 1; this.onopen?.(); }
    deliver(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  }

  it('turns server messages into bus events and matches replies to requests', async () => {
    const bus = new EventBus();
    const seen = [];
    for (const name of ['server:status', 'server:agents', 'agent:event', 'agent:approval']) bus.on(name, (p) => seen.push([name, p]));
    const client = new AgentServerClient(bus, { url: 'ws://x/ws', WebSocketImpl: FakeSocket });

    expect(await client.task('goku', 'hi')).toMatchObject({ ok: false, error: expect.stringMatching(/offline/) });
    client.connect();
    const ws = FakeSocket.last;
    ws.open();
    ws.deliver({ type: 'hello', agents: [{ id: 'goku', ready: true }] });
    ws.deliver({ type: 'event', event: agentEvent('goku', 'agent.thinking') });
    ws.deliver({ type: 'approval', requestId: 'goku-1', agentId: 'goku', tool: 'Bash', summary: 'ls' });
    expect(seen.map(([n]) => n)).toEqual(['server:status', 'server:agents', 'agent:event', 'agent:approval']);

    const pending = client.task('goku', 'Check the firewall');
    expect(ws.sent[0]).toMatchObject({ type: 'task', agentId: 'goku', text: 'Check the firewall' });
    ws.deliver({ type: 'reply', id: ws.sent[0].id, ok: true });
    expect(await pending).toMatchObject({ ok: true });
    client.close();
  });
});

describe('portrait', () => {
  const atlas = readJson('public/assets/characters/goku/goku_atlas.json');
  it("uses Goku's character card when character.json names one", () => {
    const character = { id: 'goku', ...readJson('public/assets/characters/goku/character.json') };
    expect(portraitSource(character, atlas)).toEqual({ kind: 'image', url: 'assets/characters/goku/portrait.png', alt: 'Goku, office agent' });
  });
  it('otherwise cuts a crop of the sprite atlas', () => {
    const character = { id: 'goku', portrait: { animation: 'idle_down', frame: 0, crop: { x: 29, y: 24, w: 72, h: 72 } } };
    expect(portraitSource(character, atlas)).toEqual({
      kind: 'sprite', url: 'assets/characters/goku/goku_atlas.png', sx: 29, sy: 4 * 128 + 24, sw: 72, sh: 72,
    });
  });
});
