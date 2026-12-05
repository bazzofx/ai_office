import { describe, expect, it } from 'vitest';
import { Walkability, slideMove } from '../src/game/navigation/Walkability.js';
import { NavGrid } from '../src/game/navigation/NavGrid.js';
import { insideShape } from '../src/game/map/geometry.js';
import { loadLegacyMap, loadOfficeMap } from './helpers.js';

const map = loadOfficeMap();
const walk = new Walkability(map);

describe('Walkability', () => {
  it('matches the legacy office/map.js floor plan point for point', () => {
    // office.tmj was converted from map.js; the collision must be identical.
    const legacy = loadLegacyMap();
    const legacyWalkable = (x, y) =>
      legacy.floor.some((s) => insideShape(s, x, y)) && !legacy.blocked.some((s) => insideShape(s, x, y));
    let mismatches = 0;
    for (let y = 2; y < map.height; y += 5)
      for (let x = 2; x < map.width; x += 5)
        if (walk.isWalkable(x, y) !== legacyWalkable(x, y)) mismatches++;
    expect(mismatches).toBe(0);
  });

  it('allows the spawn, blocks furniture and the outside of the map', () => {
    const spawn = map.spawns.find((s) => s.name === 'goku');
    expect(walk.isWalkable(spawn.x, spawn.y)).toBe(true);
    expect(walk.isWalkable(648, 500)).toBe(false); // AI desk ring
    expect(walk.isWalkable(-1, 300)).toBe(false);
    expect(walk.isWalkable(800, map.height + 1)).toBe(false);
  });

  it('slides along a wall instead of stopping', () => {
    // moving up-right into the top wall of the security room: x keeps changing
    const next = slideMove(walk, 789, 297, 5, -5);
    expect(next.x).toBe(794);
    expect(next.y).toBe(297);
  });
});

describe('NavGrid', () => {
  const nav = new NavGrid(walk);

  it('reaches every place from the spawn', () => {
    const spawn = map.spawns.find((s) => s.name === 'goku');
    for (const place of map.interactables) {
      expect(nav.findPath(spawn, place), place.name).not.toBeNull();
    }
  });

  it('only produces straight segments over walkable floor', () => {
    const path = nav.findPath({ x: 789, y: 310 }, { x: 228, y: 852 });
    for (let i = 1; i < path.length; i++) expect(nav.clearLine(path[i - 1], path[i])).toBe(true);
  });
});
