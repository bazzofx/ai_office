// Loads everything the office needs, in stages, because each stage names the
// files of the next: map + agents -> character definitions -> atlas metadata ->
// images. Then starts the OfficeScene with the parsed data.
import Phaser from 'phaser';
import { parseTiledMap } from '../map/TiledMap.js';
import { loadAgentConfigs } from '../../agents/AgentConfig.js';

const MAP_URL = 'maps/office.tmj';
const AGENTS_URL = 'config/agents.json';
const characterFolder = (id) => `assets/characters/${id}/`;
export const BACKGROUND_KEY = 'office-background';
export const FOREGROUND_KEY = 'office-foreground';
export const characterTexture = (id) => `character:${id}`;

export class BootScene extends Phaser.Scene {
  constructor() { super('Boot'); }

  preload() {
    this.add.text(20, 20, 'Loading Cyber Samurai HQ…', { color: '#5ee7ff', fontSize: '20px' });
    this.load.json('map', MAP_URL);
    this.load.json('agents', AGENTS_URL);
  }

  async create() {
    try {
      const mapUrl = new URL(MAP_URL, document.baseURI).href;
      const map = parseTiledMap(this.cache.json.get('map'), mapUrl);
      const agents = loadAgentConfigs(this.cache.json.get('agents'));
      const characterIds = [...new Set(agents.map((a) => a.character))];

      await this.stage(() => characterIds.forEach((id) =>
        this.load.json(`character:${id}`, `${characterFolder(id)}character.json`)));
      const characters = Object.fromEntries(characterIds.map((id) =>
        [id, { id, ...this.cache.json.get(`character:${id}`) }]));

      await this.stage(() => characterIds.forEach((id) =>
        this.load.json(`atlas:${id}`, characterFolder(id) + characters[id].atlas)));
      const atlases = Object.fromEntries(characterIds.map((id) => [id, this.cache.json.get(`atlas:${id}`)]));

      await this.stage(() => {
        this.load.image(BACKGROUND_KEY, map.background.url);
        if (map.foregroundImage) this.load.image(FOREGROUND_KEY, map.foregroundImage);
        for (const id of characterIds) {
          const a = atlases[id];
          this.load.spritesheet(characterTexture(id), characterFolder(id) + a.image,
            { frameWidth: a.frameWidth, frameHeight: a.frameHeight });
        }
      });

      this.scene.start('Office', { map, agents, characters, atlases });
    } catch (err) {
      console.error(err);
      this.add.text(20, 60, `Failed to load: ${err.message}`, { color: '#ff5a5a', fontSize: '16px' });
    }
  }

  /** Queue files, run the loader, resolve when done (reject if any file failed). */
  stage(queue) {
    return new Promise((resolve, reject) => {
      const failed = [];
      const onError = (file) => failed.push(file.src ?? file.key);
      this.load.on('loaderror', onError);
      queue();
      this.load.once('complete', () => {
        this.load.off('loaderror', onError);
        if (failed.length) reject(new Error(`could not load ${failed.join(', ')}`));
        else resolve();
      });
      this.load.start();
    });
  }
}
