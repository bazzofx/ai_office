import { describe, expect, it } from 'vitest';
import { AgentController, faceTowards, inputVelocity } from '../src/game/agents/AgentController.js';
import { Walkability } from '../src/game/navigation/Walkability.js';
import { NavGrid } from '../src/game/navigation/NavGrid.js';
import { loadOfficeMap } from './helpers.js';

const map = loadOfficeMap();
const walk = new Walkability(map);
const nav = new NavGrid(walk);
const keys = (k) => ({ up: false, down: false, left: false, right: false, sprint: false, ...k });
const make = (position = { x: 650, y: 360 }) =>
  new AgentController({ position, walk, nav, places: map.interactables, speed: 140, sprint: 1.7, random: () => 0 });
const run = (c, k, seconds) => { for (let i = 0, t = 0; i < seconds * 60; i++) c.update(1 / 60, (t += 1000 / 60), keys(k)); };

describe('inputVelocity', () => {
  it('normalises diagonals to the same speed', () => {
    const straight = inputVelocity(keys({ right: true }), 100);
    const diagonal = inputVelocity(keys({ right: true, down: true }), 100);
    expect(Math.hypot(straight.vx, straight.vy)).toBeCloseTo(100);
    expect(Math.hypot(diagonal.vx, diagonal.vy)).toBeCloseTo(100);
  });

  it('cancels opposite keys', () => {
    expect(inputVelocity(keys({ left: true, right: true }), 100)).toMatchObject({ vx: 0, vy: 0 });
  });
});

describe('faceTowards', () => {
  it('picks the dominant axis and keeps facing when not moving', () => {
    expect(faceTowards(5, 1, 'up')).toBe('right');
    expect(faceTowards(-1, -5, 'down')).toBe('up');
    expect(faceTowards(0, 0, 'left')).toBe('left');
  });
});

describe('AgentController', () => {
  it('walks at its speed and sprints faster', () => {
    const c = make();
    run(c, { right: true }, 0.5);
    expect(c.x - 650).toBeCloseTo(70, 0);
    expect(c.state).toBe('walking');
    expect(c.facing).toBe('right');
    const x = c.x;
    run(c, { left: true, sprint: true }, 0.5);
    expect(x - c.x).toBeCloseTo(119, 0);
  });

  it('never leaves walkable floor while steering into walls', () => {
    const c = make({ x: 789, y: 310 });
    for (const dir of ['up', 'left', 'down', 'right', 'up']) {
      for (let i = 0; i < 120; i++) {
        c.update(1 / 60, i * 16, keys({ [dir]: true }));
        expect(walk.isWalkable(c.x, c.y)).toBe(true);
      }
    }
  });

  it('walks to a place and performs its arrival action', () => {
    const c = make();
    expect(c.goToPlace('Gym')).toBe(true);
    run(c, {}, 30);
    expect(c.place?.name).toBe('Gym');
    expect(c.state).toBe('charging');
    expect(c.facing).toBe('right');
  });

  it('toggles standing actions and keyboard input cancels them', () => {
    const c = make();
    c.act('thinking');
    run(c, {}, 0.1);
    expect(c.state).toBe('thinking');
    run(c, { down: true }, 0.1);
    expect(c.state).toBe('walking');
    run(c, {}, 0.1);
    expect(c.state).toBe('idle');
  });
});
