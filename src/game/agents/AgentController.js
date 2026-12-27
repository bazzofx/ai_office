// Movement and activity logic for one character on the office floor. No Phaser:
// the scene feeds it input and time, a Character entity draws its state.
// (Ported from the legacy office.js POC: keyboard steering, click-to-walk along
// an A* path, places with an arrival action, auto roam.)
import { slideMove } from '../navigation/Walkability.js';

export function faceTowards(dx, dy, current) {
  if (!dx && !dy) return current;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
}

/** Keyboard direction -> velocity with the same speed in every direction (diagonals normalised). */
export function inputVelocity({ up, down, left, right }, speed) {
  const dx = (right ? 1 : 0) - (left ? 1 : 0);
  const dy = (down ? 1 : 0) - (up ? 1 : 0);
  if (!dx && !dy) return { vx: 0, vy: 0, dx, dy };
  const len = Math.hypot(dx, dy);
  return { vx: (dx / len) * speed, vy: (dy / len) * speed, dx, dy };
}

export class AgentController {
  /**
   * @param {object} o
   * @param {{x:number,y:number}} o.position feet position
   * @param {import('../navigation/Walkability.js').Walkability} o.walk
   * @param {import('../navigation/NavGrid.js').NavGrid} o.nav
   * @param {Array} o.places Interactables from the map
   * @param {number} o.speed px/s, o.sprint multiplier
   */
  constructor({ position, facing = 'down', walk, nav, places, speed, sprint = 1.7, random = Math.random }) {
    Object.assign(this, { walk, nav, places, speed, sprint, random });
    this.x = position.x;
    this.y = position.y;
    this.facing = facing;
    this.action = 'idle';   // what the character does when standing still
    this.moving = false;
    this.path = [];         // waypoints still to walk
    this.target = null;     // place being walked to
    this.place = null;      // place standing at
    this.auto = false;
    this.waitUntil = 0;
  }

  placeByName(name) {
    return this.places.find((p) => p.name === name || p.id === name) ?? null;
  }

  goTo(point, place = null) {
    const path = this.nav.findPath(this, point);
    if (!path) return false;
    this.path = path.slice(1);
    this.target = place;
    this.place = null;
    this.action = 'idle';
    return true;
  }

  goToPlace(name) {
    const p = this.placeByName(name);
    return p ? this.goTo(p, p) : false;
  }

  /** Toggle a standing action (thinking, charging, ...); stops walking. */
  act(action) {
    this.path = [];
    this.target = null;
    this.auto = false;
    this.action = this.action === action ? 'idle' : action;
  }

  /** Set a standing action from an agent event (not a toggle); stops walking. */
  setActivity(action) {
    this.path = [];
    this.target = null;
    this.auto = false;
    this.action = action;
  }

  setAuto(on) {
    this.auto = on;
    this.waitUntil = 0;
  }

  stop() {
    this.path = [];
    this.target = null;
  }

  /**
   * Advance one frame.
   * @param {number} dt seconds
   * @param {number} now ms
   * @param {{up,down,left,right,sprint}} keys held keys
   */
  update(dt, now, keys) {
    this.moving = this.keyboardStep(dt, keys) || this.pathStep(dt, now);
    if (!this.moving && this.auto && now > this.waitUntil) {
      const options = this.places.filter((p) => p !== this.place);
      if (options.length) {
        const p = options[Math.floor(this.random() * options.length)];
        this.goTo(p, p);
      }
    }
  }

  keyboardStep(dt, keys) {
    const speed = this.speed * (keys.sprint ? this.sprint : 1);
    const { vx, vy, dx, dy } = inputVelocity(keys, speed);
    if (!dx && !dy) return false;
    ({ x: this.x, y: this.y } = slideMove(this.walk, this.x, this.y, vx * dt, vy * dt));
    this.facing = faceTowards(dx, dy, this.facing);
    this.path = [];
    this.target = this.place = null;
    this.action = 'idle';
    this.auto = false;
    return true;
  }

  pathStep(dt, now) {
    if (!this.path.length) return false;
    let step = this.speed * dt;
    while (step > 0 && this.path.length) {
      const next = this.path[0];
      const dx = next.x - this.x, dy = next.y - this.y, d = Math.hypot(dx, dy);
      if (d > 0.5) this.facing = faceTowards(dx, dy, this.facing);
      if (d <= step) {
        this.x = next.x; this.y = next.y; step -= d;
        this.path.shift();
      } else {
        this.x += (dx / d) * step; this.y += (dy / d) * step; step = 0;
      }
    }
    if (!this.path.length) this.arrive(now);
    return true;
  }

  arrive(now) {
    if (this.target) {
      this.place = this.target;
      if (this.target.face) this.facing = this.target.face;
      if (this.target.action) this.action = this.target.action;
    }
    this.target = null;
    this.waitUntil = now + 3500 + this.random() * 3500;
  }

  /** Logical state for the agent model / animation resolver. */
  get state() {
    return this.moving ? 'walking' : this.action;
  }
}
