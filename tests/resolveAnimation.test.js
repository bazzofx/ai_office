import { describe, expect, it } from 'vitest';
import { resolveAnimation } from '../src/game/animation/resolveAnimation.js';
import { readJson } from './helpers.js';

const atlas = readJson('public/assets/characters/goku/goku_atlas.json');
const goku = readJson('public/assets/characters/goku/character.json');

describe('resolveAnimation', () => {
  it('maps movement and facing to walk/idle animations', () => {
    expect(resolveAnimation(goku, atlas, 'walking', 'up', true)).toMatchObject({ name: 'walk_up', flipX: false });
    expect(resolveAnimation(goku, atlas, 'idle', 'left', false)).toMatchObject({ name: 'idle_left', flipX: false });
  });

  it('flips the right-facing animation when a left one is missing', () => {
    const noLeft = { ...atlas, animations: { ...atlas.animations } };
    delete noLeft.animations.walk_left;
    expect(resolveAnimation(goku, noLeft, 'walking', 'left', true)).toMatchObject({ name: 'walk_right', flipX: true });
  });

  it('uses fallbacks and tints for states without art', () => {
    expect(resolveAnimation(goku, atlas, 'working', 'down', false).name).toBe('thinking');
    expect(resolveAnimation(goku, atlas, 'error', 'down', false)).toMatchObject({ name: 'idle_down', tint: '#ff7a7a' });
  });

  it('falls back to idle for unknown states and survives fallback loops', () => {
    expect(resolveAnimation(goku, atlas, 'dancing', 'up', false).name).toBe('idle_up');
    const loop = { fallbacks: { a: 'b', b: 'a' } };
    expect(resolveAnimation(loop, atlas, 'a', 'down', false).name).toBe('idle_down');
  });
});
