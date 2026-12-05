// Reads the keyboard for the controlled character and fires command callbacks.
// Movement: W/A/S/D or arrows, Shift to sprint. Commands are configurable per key.
import Phaser from 'phaser';

const K = Phaser.Input.Keyboard.KeyCodes;

export class KeyboardController {
  /** @param {Phaser.Scene} scene @param {Record<string, () => void>} commands key name -> handler */
  constructor(scene, commands = {}) {
    const kb = scene.input.keyboard;
    this.keys = kb.addKeys({
      up: K.UP, down: K.DOWN, left: K.LEFT, right: K.RIGHT,
      w: K.W, s: K.S, a: K.A, d: K.D, shift: K.SHIFT,
    });
    kb.on('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const handler = commands[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (handler) { handler(); e.preventDefault(); }
    });
  }

  /** Current movement intent. */
  read() {
    const k = this.keys;
    return {
      up: k.up.isDown || k.w.isDown,
      down: k.down.isDown || k.s.isDown,
      left: k.left.isDown || k.a.isDown,
      right: k.right.isDown || k.d.isDown,
      sprint: k.shift.isDown,
    };
  }
}

export const NO_KEYS = Object.freeze({ up: false, down: false, left: false, right: false, sprint: false });
