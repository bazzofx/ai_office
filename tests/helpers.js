import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parseTiledMap } from '../src/game/map/TiledMap.js';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const readJson = (rel) => JSON.parse(readFileSync(root + rel, 'utf8'));

export function loadOfficeMap() {
  return parseTiledMap(readJson('public/maps/office.tmj'), 'http://hq.test/maps/office.tmj', () => {});
}

/** The legacy office/map.js floor plan (window.MAP). */
export function loadLegacyMap() {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(root + 'office/map.js', 'utf8'), sandbox);
  return sandbox.window.MAP;
}
