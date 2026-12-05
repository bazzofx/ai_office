import { describe, expect, it } from 'vitest';
import { parseTiledMap, roomAt, toShape } from '../src/game/map/TiledMap.js';
import { loadOfficeMap } from './helpers.js';

describe('toShape', () => {
  it('converts rectangles, ellipses and polygons to absolute shapes', () => {
    expect(toShape({ x: 10, y: 20, width: 30, height: 40 })).toEqual({ type: 'rect', x1: 10, y1: 20, x2: 40, y2: 60 });
    expect(toShape({ x: 10, y: 20, width: 30, height: 40, ellipse: true }))
      .toEqual({ type: 'ellipse', cx: 25, cy: 40, rx: 15, ry: 20 });
    expect(toShape({ x: 100, y: 50, polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] }))
      .toEqual({ type: 'poly', points: [[100, 50], [110, 50], [100, 60]] });
  });

  it('ignores points with a warning', () => {
    const warnings = [];
    expect(toShape({ id: 1, name: 'p', point: true, x: 0, y: 0 }, (w) => warnings.push(w))).toBeNull();
    expect(warnings).toHaveLength(1);
  });
});

describe('office.tmj', () => {
  const map = loadOfficeMap();

  it('has the background size and resolves image URLs relative to the map', () => {
    expect([map.width, map.height]).toEqual([1672, 941]);
    expect(map.background.url).toBe('http://hq.test/assets/backgrounds/office.png');
    expect(map.foregroundImage).toBe('http://hq.test/assets/backgrounds/office_foreground.png');
  });

  it('has every layer populated', () => {
    expect(map.walkable.length).toBeGreaterThan(0);
    expect(map.collision.length).toBeGreaterThan(0);
    expect(map.foreground.every((f) => Number.isFinite(f.sortY))).toBe(true);
    expect(map.spawns.find((s) => s.name === 'goku')).toBeTruthy();
    expect(map.interactables.find((p) => p.id === 'security-desk-01')).toMatchObject({ room: 'security' });
  });

  it('finds the room under a point', () => {
    const desk = map.interactables.find((p) => p.id === 'security-desk-01');
    expect(roomAt(map, desk.x, desk.y)).toMatchObject({ id: 'security', name: 'Security Operations' });
    expect(roomAt(map, -5, -5)).toBeNull();
  });

  it('requires a Background image layer', () => {
    expect(() => parseTiledMap({ layers: [], width: 1, height: 1, tilewidth: 16, tileheight: 16 }, 'http://x/'))
      .toThrow(/Background/);
  });
});
