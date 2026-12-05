// Registers Phaser animations for one character from its atlas metadata
// (format written by extract_sprites.py: one row of frames per animation).
//
// Keys are namespaced "<characterId>:<animation>" so characters never collide.
// `holds` in character.json (e.g. charging: { loopFrom: 4 }) plays the animation
// once, then loops frames loopFrom..end ("<id>:<anim>:hold") - a power-up that
// builds and then stays charged.

export const animKey = (characterId, name) => `${characterId}:${name}`;
export const holdKey = (characterId, name) => `${characterId}:${name}:hold`;

export function registerCharacterAnimations(scene, character, atlas, textureKey) {
  const perRow = Math.floor(scene.textures.get(textureKey).source[0].width / atlas.frameWidth);
  for (const [name, a] of Object.entries(atlas.animations)) {
    const first = a.row * perRow;
    const frames = (from, to) => scene.anims.generateFrameNumbers(textureKey, { start: first + from, end: first + to });
    const hold = character.holds?.[name];
    scene.anims.create({
      key: animKey(character.id, name),
      frames: frames(0, a.frames - 1),
      frameRate: a.fps,
      repeat: hold ? 0 : -1,
    });
    if (hold) {
      scene.anims.create({
        key: holdKey(character.id, name),
        frames: frames(hold.loopFrom, a.frames - 1),
        frameRate: a.fps,
        repeat: -1,
      });
    }
  }
}
