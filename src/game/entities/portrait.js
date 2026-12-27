// Where a character's dialog portrait comes from. Pure.
// character.json "portrait" options:
//   { "image": "portrait.png" }                         a picture in the character folder, shown whole
//   { "animation", "frame", "crop": {x,y,w,h} }         cut from the sprite atlas (crop in frame pixels)
// Without one, the dialog shows the whole first idle_down frame of the atlas.

export const characterFolder = (id) => `assets/characters/${id}/`;

/**
 * @returns {{ kind: 'image', url: string, alt: string }
 *         | { kind: 'sprite', url: string, sx: number, sy: number, sw: number, sh: number }}
 */
export function portraitSource(character, atlas) {
  const p = character.portrait ?? {};
  if (p.image) return { kind: 'image', url: characterFolder(character.id) + p.image, alt: p.alt ?? '' };

  const fw = atlas.frameWidth, fh = atlas.frameHeight;
  const anim = atlas.animations[p.animation ?? 'idle_down'] ?? Object.values(atlas.animations)[0];
  const frame = Math.min(p.frame ?? 0, (anim.frames ?? 1) - 1);
  const crop = p.crop ?? { x: 0, y: 0, w: fw, h: fh };
  return {
    kind: 'sprite',
    url: characterFolder(character.id) + atlas.image,
    sx: frame * fw + crop.x,
    sy: anim.row * fh + crop.y,
    sw: crop.w,
    sh: crop.h,
  };
}
