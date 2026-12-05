// Point-in-shape tests for map shapes. Shapes use one plain format everywhere:
//   { type: 'rect', x1, y1, x2, y2 }
//   { type: 'ellipse', cx, cy, rx, ry }
//   { type: 'poly', points: [[x, y], ...] }
// (Same format as the legacy office/map.js, so its tuning carries over unchanged.)

export function insideShape(s, x, y) {
  if (s.type === 'rect') return x >= s.x1 && x <= s.x2 && y >= s.y1 && y <= s.y2;
  if (s.type === 'ellipse') return ((x - s.cx) / s.rx) ** 2 + ((y - s.cy) / s.ry) ** 2 <= 1;
  // even-odd ray cast
  let hit = false;
  const p = s.points;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i];
    const [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export function shapeBounds(s) {
  if (s.type === 'rect') return { x: s.x1, y: s.y1, width: s.x2 - s.x1, height: s.y2 - s.y1 };
  if (s.type === 'ellipse') return { x: s.cx - s.rx, y: s.cy - s.ry, width: s.rx * 2, height: s.ry * 2 };
  const xs = s.points.map((p) => p[0]);
  const ys = s.points.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
