// The office: background, foreground occluders, characters, input, debug overlay.
// Composes the systems; holds no agent-specific behaviour (that comes from config).
import Phaser from 'phaser';
import { BACKGROUND_KEY, FOREGROUND_KEY, characterTexture } from './BootScene.js';
import { roomAt } from '../map/TiledMap.js';
import { addForeground } from '../map/ForegroundLayer.js';
import { Walkability } from '../navigation/Walkability.js';
import { NavGrid } from '../navigation/NavGrid.js';
import { AgentController } from '../agents/AgentController.js';
import { registerCharacterAnimations } from '../animation/AnimationRegistry.js';
import { Character } from '../entities/Character.js';
import { portraitSource } from '../entities/portrait.js';
import { KeyboardController, NO_KEYS } from '../input/KeyboardController.js';
import { DebugOverlay } from '../debug/DebugOverlay.js';

export class OfficeScene extends Phaser.Scene {
  constructor() { super('Office'); }

  create({ map, agents, characters, atlases }) {
    const bus = this.registry.get('bus');
    const manager = this.registry.get('agentManager');
    this.bus = bus;
    this.manager = manager;
    this.map = map;

    this.scale.setGameSize(map.width, map.height);
    this.cameras.main.setBounds(0, 0, map.width, map.height);
    this.add.image(map.background.x, map.background.y, BACKGROUND_KEY).setOrigin(0).setDepth(-1e6);
    // Without an overlay image, props are cut from the opaque background (rects then hide more).
    if (map.foregroundImage) addForeground(this, FOREGROUND_KEY, map.foreground);
    else addForeground(this, BACKGROUND_KEY, map.foreground, map.background);

    const walk = new Walkability(map);
    const nav = new NavGrid(walk);
    const places = map.interactables;

    for (const [id, character] of Object.entries(characters)) {
      const texture = characterTexture(id);
      // Sprites are pixel art: keep them crisp when scaled.
      this.textures.get(texture).setFilter(Phaser.Textures.FilterMode.NEAREST);
      registerCharacterAnimations(this, character, atlases[id], texture);
    }

    manager.register(agents);
    this.actors = agents.map((agent) => {
      const character = characters[agent.character];
      const spawn = this.spawnFor(agent, places);
      const controller = new AgentController({
        position: spawn, facing: spawn.face ?? 'down', walk, nav, places,
        speed: character.speed ?? 140, sprint: character.sprintMultiplier ?? 1.7,
      });
      controller.action = agent.state === 'walking' ? 'idle' : agent.state;
      const view = new Character(this, {
        id: agent.id, name: agent.name, character, atlas: atlases[agent.character],
        textureKey: characterTexture(agent.character), x: spawn.x, y: spawn.y,
      });
      view.enableClick(agent.id);
      return { id: agent.id, agent, character, controller, view, portrait: portraitSource(character, atlases[agent.character]) };
    });
    // Phase 1: the first agent is steered by the user; others would follow their own events.
    this.selected = this.actors[0] ?? null;

    this.debug = new DebugOverlay(this, map);
    if (new URLSearchParams(location.search).has('debug')) this.setDebug(true);

    const special = () => this.selected?.character.special;
    this.keyboard = new KeyboardController(this, {
      t: () => this.command({ type: 'action', value: 'thinking' }),
      c: () => special() && this.command({ type: 'action', value: special() }),
      g: () => this.setDebug(!this.debug.visible),
      F2: () => this.setDebug(!this.debug.visible),
      '`': () => this.setDebug(!this.debug.visible),
    });

    // Clicking a character opens its dialog; clicking the floor walks the selected one there.
    this.input.on('pointerdown', (pointer, over) => {
      const clicked = over.map((o) => o.getData?.('actorId')).find(Boolean);
      if (clicked) { this.openDialog(clicked); return; }
      if (!this.selected) return;
      const c = this.selected.controller;
      c.setAuto(false);
      if (!c.goTo({ x: pointer.worldX, y: pointer.worldY })) {
        manager.log(this.selected.id, "can't get there", 'warn');
      }
    });

    const offCommand = bus.on('agent:command', (cmd) => this.command(cmd));
    const offDebug = bus.on('debug:set', (on) => this.setDebug(on));
    const offOpen = bus.on('agent:open-request', ({ agentId }) => this.openDialog(agentId));
    // While the person types in a dialog, the game must not eat W/A/S/D/T/C/G.
    const offTyping = bus.on('ui:typing', (typing) => this.setKeyboard(!typing));
    this.events.once('shutdown', () => { offCommand(); offDebug(); offOpen(); offTyping(); });

    bus.emit('office:ready', {
      places: places.map((p) => ({ id: p.id, name: p.name, room: p.room })),
      special: special() ?? null,
    });
  }

  spawnFor(agent, places) {
    if (agent.position) return agent.position;
    const named = this.map.spawns.find((s) => s.name === agent.spawn);
    if (named) return named;
    const desk = places.find((p) => p.id === agent.workstation);
    if (desk) return desk;
    console.warn(`No spawn for agent ${agent.id}; using map centre`);
    return { x: this.map.width / 2, y: this.map.height / 2 };
  }

  /** Commands from the keyboard or the UI, for the selected (or named) agent. */
  command({ agentId, type, value }) {
    const actor = agentId ? this.actors.find((a) => a.id === agentId) : this.selected;
    if (!actor) return;
    const c = actor.controller;
    if (type === 'goto') {
      c.setAuto(false);
      if (!c.goToPlace(value)) this.manager.log(actor.id, `can't reach ${value}`, 'warn');
    } else if (type === 'action') {
      c.act(value);
    } else if (type === 'state') {
      c.setActivity(value);
    } else if (type === 'auto') {
      c.setAuto(value ?? !c.auto);
    }
  }

  openDialog(agentId) {
    const actor = this.actors.find((a) => a.id === agentId);
    if (!actor) return;
    this.selected = actor;
    this.bus.emit('agent:selected', { agentId, special: actor.character.special ?? null });
    this.bus.emit('agent:open', { agentId, portrait: actor.portrait });
  }

  setKeyboard(on) {
    const kb = this.input.keyboard;
    kb.enabled = on;
    if (on) kb.enableGlobalCapture();
    else { kb.disableGlobalCapture(); kb.resetKeys(); }
  }

  setDebug(on) {
    this.debug.setVisible(on);
    this.bus.emit('debug:toggled', on);
  }

  update(time, delta) {
    const dt = Math.min(delta / 1000, 0.05);
    for (const actor of this.actors) {
      const c = actor.controller;
      c.update(dt, time, actor === this.selected ? this.keyboard.read() : NO_KEYS);
      actor.view.sync({ x: c.x, y: c.y, state: c.state, facing: c.facing, moving: c.moving });
      this.manager.update(actor.id, {
        state: c.state,
        room: roomAt(this.map, c.x, c.y),
        place: c.place?.name ?? null,
        auto: c.auto,
      });
    }
    this.debug.update(this.actors.map((a) => a.controller), this.input.activePointer);
  }
}
