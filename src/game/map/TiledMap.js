// Parses the Tiled JSON office map into plain data. No Phaser here, so it is unit-testable.
//
// Layers read (by name):
//   Background    image layer  - the office artwork
//   Walkable      objects      - floor shapes; a character's FEET must be inside one
//   Collision     objects      - blocked shapes; feet must be outside all of them
//   Interactables point objs  - workstations / places (props: id, room, face, action)
//   AgentSpawns   point objs   - named after the agent id (props: face)
//   Foreground    rect objs    - parts of the artwork drawn above characters (prop: sortY);
//                              layer prop "image" = transparent overlay to cut them from
//                              (built by tools/make_foreground.py), else the background
//   Triggers      rect objs    - rooms (prop: id), name = display name
// Rectangles, ellipses and polygons are supported; polylines/text are ignored with a warning.
import { insideShape } from './geometry.js';

const propsOf = (o) => Object.fromEntries((o.properties ?? []).map((p) => [p.name, p.value]));

export function toShape(o, warn = console.warn) {
  if (o.polygon) {
    return { type: 'poly', points: o.polygon.map((p) => [o.x + p.x, o.y + p.y]) };
  }
  if (o.point || o.polyline || o.text) {
    warn(`TiledMap: object "${o.name}" (#${o.id}) is not an area shape; ignored`);
    return null;
  }
  if (o.rotation) warn(`TiledMap: object "${o.name}" (#${o.id}) is rotated; rotation ignored`);
  if (o.ellipse) {
    const rx = o.width / 2, ry = o.height / 2;
    return { type: 'ellipse', cx: o.x + rx, cy: o.y + ry, rx, ry };
  }
  return { type: 'rect', x1: o.x, y1: o.y, x2: o.x + o.width, y2: o.y + o.height };
}

export function parseTiledMap(json, mapUrl, warn = console.warn) {
  const layer = (name) => json.layers.find((l) => l.name === name);
  const objects = (name) => layer(name)?.objects ?? [];
  const shapes = (name) =>
    objects(name)
      .map((o) => {
        const s = toShape(o, warn);
        return s && { ...s, name: o.name, id: o.id };
      })
      .filter(Boolean);

  const mapProps = propsOf(json);
  const width = mapProps.pixelWidth ?? json.width * json.tilewidth;
  const height = mapProps.pixelHeight ?? json.height * json.tileheight;

  const bg = layer('Background');
  if (!bg || bg.type !== 'imagelayer') throw new Error('Map needs an image layer named "Background"');

  const points = (name) =>
    objects(name).map((o) => ({ name: o.name, x: o.x, y: o.y, ...propsOf(o) }));

  const fgLayer = layer('Foreground');
  const fgImage = fgLayer && propsOf(fgLayer).image;

  return {
    width,
    height,
    background: { url: new URL(bg.image, mapUrl).href, x: bg.x ?? 0, y: bg.y ?? 0 },
    walkable: shapes('Walkable'),
    collision: shapes('Collision'),
    interactables: points('Interactables'),
    spawns: points('AgentSpawns'),
    foregroundImage: fgImage ? new URL(fgImage, mapUrl).href : null,
    foreground: objects('Foreground').map((o) => ({
      name: o.name, x: o.x, y: o.y, width: o.width, height: o.height,
      sortY: propsOf(o).sortY ?? o.y + o.height,
    })),
    rooms: objects('Triggers').map((o) => ({
      id: propsOf(o).id ?? o.name, name: o.name, shape: toShape(o, warn),
    })),
  };
}

/** Room whose trigger contains the point, or null. First match wins (order in Tiled). */
export function roomAt(map, x, y) {
  return map.rooms.find((r) => r.shape && insideShape(r.shape, x, y)) ?? null;
}
