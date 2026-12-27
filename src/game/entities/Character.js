// Draws one character: shadow, animated sprite (feet on the anchor), name tag.
// Holds no behaviour: call sync() every frame with the controller's state.
import Phaser from 'phaser';
import { resolveAnimation } from '../animation/resolveAnimation.js';
import { animKey, holdKey } from '../animation/AnimationRegistry.js';

const NAME_TAG_DEPTH = 1e6; // above every world object

export const STATE_COLORS = {
  idle: 0x8d96ad, walking: 0x5ee7ff, thinking: 0xffd166, working: 0x7cf29a,
  error: 0xff5a5a, charging: 0x6ea8ff,
};

export class Character {
  constructor(scene, { id, name, character, atlas, textureKey, x, y }) {
    this.scene = scene;
    this.id = id;
    this.character = character;
    this.atlas = atlas;
    this.textureKey = textureKey;
    const scale = character.scale ?? 1;
    const { frameWidth: fw, frameHeight: fh, anchor } = atlas;

    const sh = character.shadow ?? { rx: 18, ry: 6 };
    this.shadow = scene.add.ellipse(x, y, sh.rx * 2, sh.ry * 2, 0x000000, 0.35);

    // Origin at the feet anchor, so position == feet and switching animations never shifts the body.
    this.sprite = scene.add.sprite(x, y, textureKey).setOrigin(anchor.x / fw, anchor.y / fh).setScale(scale);

    this.headOffset = (character.headY ?? anchor.y - 30) * scale + 6;
    this.tag = scene.add.text(x, y, name, {
      fontFamily: 'system-ui, sans-serif', fontSize: '13px', fontStyle: '600',
      color: '#e8ecff', stroke: '#0d0f17', strokeThickness: 4,
    }).setOrigin(0.5, 1).setDepth(NAME_TAG_DEPTH);
    this.dot = scene.add.circle(x, y, 4, STATE_COLORS.idle).setStrokeStyle(2, 0x0d0f17).setDepth(NAME_TAG_DEPTH);

    this.current = null; // resolved animation key currently playing
  }

  /**
   * Make the character clickable. Hit box in frame pixels: character.hitbox
   * {x,y,w,h}, or a body-sized box above the feet anchor.
   */
  enableClick(actorId) {
    const { anchor } = this.atlas;
    const hb = this.character.hitbox ?? { x: anchor.x - 30, y: anchor.y - 96, w: 60, h: 98 };
    this.sprite.setInteractive({
      hitArea: new Phaser.Geom.Rectangle(hb.x, hb.y, hb.w, hb.h),
      hitAreaCallback: Phaser.Geom.Rectangle.Contains,
      useHandCursor: true,
    });
    this.sprite.setData('actorId', actorId);
  }

  sync({ x, y, state, facing, moving }) {
    this.sprite.setPosition(Math.round(x), Math.round(y));
    this.shadow.setPosition(x, y);
    // Depth sorting by feet: whoever stands lower on screen is drawn in front.
    this.sprite.setDepth(y);
    this.shadow.setDepth(y - 0.5);
    const tagY = y - this.headOffset;
    this.tag.setPosition(x + 5, tagY);
    this.dot.setPosition(x - this.tag.width / 2 - 2, tagY - this.tag.height / 2);
    this.dot.setFillStyle(STATE_COLORS[state] ?? STATE_COLORS.idle);

    const anim = resolveAnimation(this.character, this.atlas, state, facing, moving);
    const key = animKey(this.character.id, anim.name);
    this.sprite.setFlipX(anim.flipX);
    if (anim.tint) this.sprite.setTint(Phaser.Display.Color.HexStringToColor(anim.tint).color);
    else this.sprite.clearTint();
    if (key !== this.current) {
      this.current = key;
      this.sprite.play(key);
      const hold = holdKey(this.character.id, anim.name);
      if (this.scene.anims.exists(hold)) this.sprite.chain(hold);
    }
  }

  destroy() {
    for (const o of [this.shadow, this.sprite, this.tag, this.dot]) o.destroy();
  }
}
