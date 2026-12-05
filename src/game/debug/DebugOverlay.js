// Debug view of the map data drawn over the office (toggle with G, F2 or `).
//   green fill   Walkable floor          red    Collision (blocked)
//   blue         room Triggers + names   yellow Foreground occluders
//   white        places / workstations   cyan   character feet and current path
// The top-left readout shows the cursor in map pixels, for editing the map in Tiled.
import { shapeBounds } from '../map/geometry.js';

const DEPTH = 2e6;

function drawShape(g, s) {
  if (s.type === 'rect') return g.fillRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1).strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
  if (s.type === 'ellipse') return g.fillEllipse(s.cx, s.cy, s.rx * 2, s.ry * 2).strokeEllipse(s.cx, s.cy, s.rx * 2, s.ry * 2);
  const pts = s.points.map(([x, y]) => ({ x, y }));
  g.fillPoints(pts, true);
  g.strokePoints(pts, true);
}

export class DebugOverlay {
  constructor(scene, map) {
    this.scene = scene;
    const g = scene.add.graphics().setDepth(DEPTH);
    g.fillStyle(0x34ff8a, 0.18).lineStyle(1, 0x34ff8a, 0.8);
    map.walkable.forEach((s) => drawShape(g, s));
    g.fillStyle(0xff3355, 0.3).lineStyle(2, 0xff3355, 1);
    map.collision.forEach((s) => drawShape(g, s));
    g.fillStyle(0, 0).lineStyle(1, 0xffe14d, 0.9);
    map.foreground.forEach((f) => g.strokeRect(f.x, f.y, f.width, f.height));
    g.lineStyle(2, 0x5a8cff, 0.9);
    const labels = map.rooms.filter((r) => r.shape).map((r) => {
      const b = shapeBounds(r.shape);
      g.strokeRect(b.x, b.y, b.width, b.height);
      return scene.add.text(b.x + 4, b.y + 3, r.name, {
        fontSize: '11px', color: '#9fc0ff', backgroundColor: '#0d0f17cc',
      }).setDepth(DEPTH);
    });
    g.fillStyle(0xffffff, 1);
    map.interactables.forEach((p) => g.fillRect(p.x - 4, p.y - 4, 8, 8));

    this.dynamic = scene.add.graphics().setDepth(DEPTH + 1);
    this.cursor = scene.add.text(6, 6, '', {
      fontFamily: 'ui-monospace, monospace', fontSize: '13px', color: '#5ee7ff', backgroundColor: '#0d0f17dd',
      padding: { x: 6, y: 3 },
    }).setDepth(DEPTH + 2).setScrollFactor(0);
    this.objects = [g, this.dynamic, this.cursor, ...labels];
    this.setVisible(false);
  }

  setVisible(on) {
    this.visible = on;
    this.objects.forEach((o) => o.setVisible(on));
  }

  toggle() {
    this.setVisible(!this.visible);
    return this.visible;
  }

  /** @param {Array<{x,y,path}>} agents controllers */
  update(agents, pointer) {
    if (!this.visible) return;
    const d = this.dynamic.clear();
    for (const a of agents) {
      d.lineStyle(2, 0x5ee7ff, 0.9);
      if (a.path.length) {
        d.beginPath().moveTo(a.x, a.y);
        a.path.forEach((p) => d.lineTo(p.x, p.y));
        d.strokePath();
      }
      d.fillStyle(0x5ee7ff, 1).fillCircle(a.x, a.y, 3);
    }
    const p = this.scene.cameras.main.getWorldPoint(pointer.x, pointer.y);
    this.cursor.setText(`x ${Math.round(p.x)}  y ${Math.round(p.y)}`);
  }
}
