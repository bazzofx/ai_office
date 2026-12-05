// Maps a character's logical state to an animation in its atlas. Pure (no Phaser).
//
// Common interface every character supports:
//   walking            -> walk_<facing>
//   idle               -> idle_<facing>
//   thinking / working / error / any special action (e.g. charging) -> that name
// Missing animations are resolved in this order:
//   1. *_left missing   -> the *_right animation flipped horizontally
//   2. character.fallbacks[name] (e.g. working -> thinking)
//   3. idle_<facing>, then idle_down

export function animationName(state, facing, moving) {
  if (moving) return `walk_${facing}`;
  if (!state || state === 'idle' || state === 'walking') return `idle_${facing}`;
  return state;
}

export function resolveAnimation(character, atlas, state, facing, moving) {
  const has = (n) => Boolean(atlas.animations[n]);
  const tint = character.tints?.[state] ?? null;
  const tried = new Set();
  let name = animationName(state, facing, moving);

  while (!tried.has(name)) {
    tried.add(name);
    if (has(name)) return { name, flipX: false, tint };
    if (name.endsWith('_left')) {
      const right = name.replace(/_left$/, '_right');
      if (has(right)) return { name: right, flipX: true, tint };
    }
    const next = character.fallbacks?.[name];
    if (next) { name = next; continue; }
    break;
  }
  for (const n of [`idle_${facing}`, 'idle_down']) if (has(n)) return { name: n, flipX: false, tint };
  return { name: Object.keys(atlas.animations)[0], flipX: false, tint };
}
