// Answers "may a character's feet stand here?" for the office map:
// inside some Walkable shape, outside every Collision shape, inside the map.
import { insideShape } from '../map/geometry.js';

export class Walkability {
  constructor({ width, height, walkable, collision }) {
    this.width = width;
    this.height = height;
    this.floor = walkable;
    this.blocked = collision;
  }

  isWalkable(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false;
    return this.floor.some((s) => insideShape(s, x, y)) && !this.blocked.some((s) => insideShape(s, x, y));
  }
}

/**
 * Move the feet by (dx, dy), testing each axis on its own so a character
 * slides along a wall instead of sticking to it. Returns the new position.
 */
export function slideMove(walk, x, y, dx, dy) {
  const nx = x + dx;
  if (dx && walk.isWalkable(nx, y)) x = nx;
  const ny = y + dy;
  if (dy && walk.isWalkable(x, ny)) y = ny;
  return { x, y };
}
