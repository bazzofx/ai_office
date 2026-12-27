// Entry point: wires the event bus and agent model to the Phaser game and the DOM UI.
// Game and UI never import each other; both only see the bus (and read agent models).
import Phaser from 'phaser';
import { EventBus } from './core/EventBus.js';
import { AgentManager } from './agents/AgentManager.js';
import { mountAgentStateManager } from './agents/AgentStateManager.js';
import { AgentServerClient } from './net/AgentServerClient.js';
import { BootScene } from './game/scenes/BootScene.js';
import { OfficeScene } from './game/scenes/OfficeScene.js';
import { mountAgentPanel } from './ui/AgentPanel.js';
import { mountActivityLog } from './ui/ActivityLog.js';
import { mountAgentDialog } from './ui/AgentDialog.js';
import { mountCveBoard } from './ui/CveBoard.js';
import { mountReportQueue } from './ui/ReportQueue.js';
import { mountAdminPanel } from './ui/AdminPanel.js';
import './ui/styles.css';
import './ui/panels.css';

const bus = new EventBus();
const agentManager = new AgentManager(bus);

mountAgentPanel(document.getElementById('agent-panel'), bus);
mountActivityLog(document.getElementById('activity-log'), bus);

// Agent server link: agent events drive the characters, the dialog sends tasks.
const client = new AgentServerClient(bus);
mountAgentStateManager(bus, agentManager);
mountAgentDialog(document.getElementById('game'), bus, client);
mountCveBoard(document.body, document.getElementById('cve-toggle'), bus, client);
mountReportQueue(document.body, document.getElementById('report-toggle'), bus, client);
mountAdminPanel(document.body, document.getElementById('admin-toggle'), bus, client);
client.connect();

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#0d0f17',
  width: 1672,          // replaced by the map's size once it is loaded
  height: 941,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  callbacks: {
    preBoot: (g) => {
      g.registry.set('bus', bus);
      g.registry.set('agentManager', agentManager);
    },
  },
  scene: [BootScene, OfficeScene],
});

// Phaser only re-fits on window resize; also re-fit when the game's container changes
// size (sidebar layout, responsive breakpoints, emulated viewports).
new ResizeObserver(() => game.scale.refresh()).observe(document.getElementById('game'));

// Handy from the browser console while developing.
window.hq = { game, bus, agentManager, client };
