// One-off converter: office/map.js (hand-tuned floor plan of the legacy canvas POC)
// -> public/maps/office.tmj (Tiled JSON, the source of truth from now on).
//
//   node tools/mapjs-to-tmj.mjs
//
// Re-running overwrites office.tmj, so only do it if map.js is still where you
// edit the floor plan. Rooms (Triggers) and plant occluders (Foreground) are
// added here because map.js does not describe them. After changing Foreground,
// run `python tools/make_foreground.py` to rebuild the overlay image.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(`${root}office/map.js`, 'utf8'), sandbox);
const MAP = sandbox.window.MAP;

const TILE = 16;
let nextId = 1;
const props = (obj) =>
  Object.entries(obj).map(([name, value]) => ({
    name,
    type: typeof value === 'number' ? 'float' : 'string',
    value,
  }));

const base = (name, cls, extra = {}) => ({
  id: nextId++, name, type: cls, rotation: 0, visible: true, ...extra,
});

function shape(s, name, cls) {
  if (s.type === 'rect') {
    return base(name, cls, { x: s.x1, y: s.y1, width: s.x2 - s.x1, height: s.y2 - s.y1 });
  }
  if (s.type === 'ellipse') {
    return base(name, cls, {
      x: s.cx - s.rx, y: s.cy - s.ry, width: s.rx * 2, height: s.ry * 2, ellipse: true,
    });
  }
  const [x0, y0] = s.points[0];
  return base(name, cls, {
    x: x0, y: y0, width: 0, height: 0,
    polygon: s.points.map(([x, y]) => ({ x: x - x0, y: y - y0 })),
  });
}

// Names for map.js `blocked`, in its order (see the comments there).
const BLOCKED_NAMES = [
  'ai-desk-ring',
  ...Array.from({ length: 18 }, (_, i) => `plant-${i + 1}`),
  'secretary-bookshelf', 'secretary-desk', 'meeting-table',
  'cafe-counter', 'cafe-table-1', 'cafe-table-2', 'cafe-table-3',
  'lounge-sofa-left', 'lounge-sofa-back', 'lounge-table', 'lounge-sofa-right',
  'pool-table', 'break-sofa', 'arcade', 'beanbag',
];
if (BLOCKED_NAMES.length !== MAP.blocked.length) {
  throw new Error(`map.js has ${MAP.blocked.length} blocked shapes, names list has ${BLOCKED_NAMES.length}`);
}

const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

// Rooms: id/name per area, used for "Goku entered X". First match wins.
const ROOMS = [
  ['marketing', 'Marketing', 140, 120, 200, 214],
  ['research', 'Research', 340, 120, 166, 214],
  ['cve', 'CVE Analyst', 506, 120, 172, 214],
  ['security', 'Security Operations', 678, 120, 192, 214],
  ['pentest', 'Pen Testing', 870, 120, 230, 214],
  ['secretary', 'Secretary', 130, 360, 290, 140],
  ['meeting', 'Meeting Room', 130, 500, 290, 170],
  ['lounge', 'Lounge', 876, 370, 360, 264],
  ['cafe', 'Café', 130, 670, 410, 250],
  ['entrance', 'Entrance', 540, 670, 280, 271],
  ['break', 'Break Room', 820, 670, 470, 250],
  ['gym', 'Gym', 1290, 480, 382, 461],
  ['training', 'Training Ground', 1120, 150, 552, 330],
  ['hall', 'Main Hall', 130, 334, 1160, 336],
];

const PLACE_ROOM = {
  'Marketing': 'marketing', 'Research': 'research', 'CVE Analyst': 'cve',
  'Security Engineer': 'security', 'Pen Tester': 'pentest', 'Secretary': 'secretary',
  'Meeting Room': 'meeting', 'AI Core': 'hall', 'Lounge': 'lounge', 'Café': 'cafe',
  'Break Room': 'break', 'Gym': 'gym', 'Training Ground': 'training', 'Entrance': 'entrance',
};

const layer = (id, name, objects) => ({
  id, name, type: 'objectgroup', draworder: 'topdown', opacity: 1, visible: true, x: 0, y: 0, objects,
});

const walkable = MAP.floor.map((s, i) => shape(s, `floor-${i + 1}`, 'floor'));
const collision = MAP.blocked.map((s, i) => shape(s, BLOCKED_NAMES[i], 'blocked'));

const interactables = Object.entries(MAP.places).map(([name, p]) =>
  base(name, 'workstation', {
    x: p.x, y: p.y, width: 0, height: 0, point: true,
    properties: props({
      id: name === 'Security Engineer' ? 'security-desk-01' : slug(name),
      room: PLACE_ROOM[name], face: p.face, action: p.action,
    }),
  }));

const security = MAP.places['Security Engineer'];
const spawns = [
  base('goku', 'spawn', { x: security.x, y: security.y, width: 0, height: 0, point: true,
    properties: props({ face: 'up' }) }),
];

// Plants are tall: crop each one out of the background and draw it at its pot's
// depth, so a character standing behind the plant is hidden by its leaves.
const foreground = MAP.blocked
  .map((s, i) => [s, BLOCKED_NAMES[i]])
  .filter(([, n]) => n.startsWith('plant-'))
  .map(([s, n]) => {
    // The rect only has to contain the leaves: tools/make_foreground.py keeps
    // just the foliage pixels inside it, the rest of the overlay is transparent.
    const x = Math.round(s.cx - s.rx - 10), y = Math.round(s.cy - 72);
    return base(n, 'occluder', {
      x, y, width: Math.round(s.rx * 2 + 20), height: Math.round(72 + s.ry),
      properties: props({ sortY: s.cy }),
    });
  });

const triggers = ROOMS.map(([id, name, x, y, w, h]) =>
  base(name, 'room', { x, y, width: w, height: h, properties: props({ id }) }));

const tmj = {
  type: 'map', version: '1.10', tiledversion: '1.11.0',
  orientation: 'orthogonal', renderorder: 'right-down', infinite: false, compressionlevel: -1,
  width: Math.ceil(MAP.width / TILE), height: Math.ceil(MAP.height / TILE),
  tilewidth: TILE, tileheight: TILE, tilesets: [],
  properties: props({
    pixelWidth: MAP.width, pixelHeight: MAP.height,
    collisionModel: 'feet point must be inside a Walkable shape and outside every Collision shape',
  }),
  layers: [
    { id: 1, name: 'Background', type: 'imagelayer', image: '../assets/backgrounds/office.png',
      imagewidth: MAP.width, imageheight: MAP.height, opacity: 1, visible: true, x: 0, y: 0,
      repeatx: false, repeaty: false },
    layer(2, 'Walkable', walkable),
    layer(3, 'Collision', collision),
    layer(4, 'Interactables', interactables),
    layer(5, 'AgentSpawns', spawns),
    { ...layer(6, 'Foreground', foreground),
      properties: props({ image: '../assets/backgrounds/office_foreground.png' }) },
    layer(7, 'Triggers', triggers),
  ],
  nextlayerid: 8,
  nextobjectid: nextId,
};

writeFileSync(`${root}public/maps/office.tmj`, JSON.stringify(tmj, null, 1) + '\n');
console.log(`office.tmj: ${walkable.length} floor, ${collision.length} blocked, ` +
  `${interactables.length} places, ${foreground.length} occluders, ${triggers.length} rooms`);
