// Draws parts of the background artwork again, above characters, at their own depth.
// Each Foreground object in Tiled marks a tall prop (plant, desk front, ...) and its
// sortY: a character whose feet are above sortY is hidden behind it, below is in front.
// The props are cut from a transparent overlay of the artwork (only the leaves etc.
// are opaque), or from the background itself when there is no overlay.

export function addForeground(scene, textureKey, items, offset = { x: 0, y: 0 }) {
  const texture = scene.textures.get(textureKey);
  return items.map((it) => {
    const frame = `fg:${it.name}:${it.x},${it.y}`;
    if (!texture.has(frame)) texture.add(frame, 0, it.x - offset.x, it.y - offset.y, it.width, it.height);
    return scene.add.image(it.x, it.y, textureKey, frame).setOrigin(0).setDepth(it.sortY);
  });
}
