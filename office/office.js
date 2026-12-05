// One animated agent walking around the office. Needs map.js and the sprite atlas.
(() => {
  const CELL = 8;              // pathfinding grid size, px
  const SPEED = 140;           // walking speed, px per second
  const SPRITE_SCALE = 0.72;   // character size on the map

  const canvas = document.getElementById("office");
  const ctx = canvas.getContext("2d");
  const meta = window.ATLASES.goku;
  const map = window.MAP;
  canvas.width = map.width;
  canvas.height = map.height;

  // ---------------- walkable grid ----------------
  function inside(s, x, y) {
    if (s.type === "rect") return x >= s.x1 && x <= s.x2 && y >= s.y1 && y <= s.y2;
    if (s.type === "ellipse") return ((x - s.cx) / s.rx) ** 2 + ((y - s.cy) / s.ry) ** 2 <= 1;
    let hit = false;
    for (let i = 0, j = s.points.length - 1; i < s.points.length; j = i++) {
      const [xi, yi] = s.points[i], [xj, yj] = s.points[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }
  const walkable = (x, y) =>
    map.floor.some(s => inside(s, x, y)) && !map.blocked.some(s => inside(s, x, y));

  const cols = Math.ceil(map.width / CELL), rows = Math.ceil(map.height / CELL);
  const grid = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      grid[r * cols + c] = walkable((c + 0.5) * CELL, (r + 0.5) * CELL) ? 1 : 0;

  const free = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows && grid[r * cols + c] === 1;
  const centre = i => ({ x: (i % cols + 0.5) * CELL, y: (Math.floor(i / cols) + 0.5) * CELL });

  function nearestFree(x, y) {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < grid.length; i++) {
      if (!grid[i]) continue;
      const p = centre(i), d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // ---------------- A* ----------------
  function findPath(from, to) {
    const start = nearestFree(from.x, from.y), goal = nearestFree(to.x, to.y);
    const cost = new Float64Array(grid.length).fill(Infinity);
    const prev = new Int32Array(grid.length).fill(-1);
    const done = new Uint8Array(grid.length);
    const gc = goal % cols, gr = Math.floor(goal / cols);
    const guess = i => Math.hypot(i % cols - gc, Math.floor(i / cols) - gr);
    const open = [[guess(start), start]];       // binary heap of [priority, cell]
    const push = item => {
      let i = open.push(item) - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (open[p][0] <= item[0]) break;
        open[i] = open[p]; i = p;
      }
      open[i] = item;
    };
    const pop = () => {
      const top = open[0], last = open.pop();
      if (open.length) {
        let i = 0;
        for (;;) {
          let k = 2 * i + 1;
          if (k >= open.length) break;
          if (k + 1 < open.length && open[k + 1][0] < open[k][0]) k++;
          if (open[k][0] >= last[0]) break;
          open[i] = open[k]; i = k;
        }
        open[i] = last;
      }
      return top;
    };
    cost[start] = 0;
    while (open.length) {
      const [, cur] = pop();
      if (cur === goal) break;
      if (done[cur]) continue;
      done[cur] = 1;
      const c = cur % cols, r = Math.floor(cur / cols);
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if ((!dr && !dc) || !free(c + dc, r + dr)) continue;
          if (dr && dc && (!free(c + dc, r) || !free(c, r + dr))) continue;  // no corner cutting
          const n = (r + dr) * cols + c + dc;
          const g = cost[cur] + (dr && dc ? Math.SQRT2 : 1);
          if (g < cost[n]) { cost[n] = g; prev[n] = cur; push([g + guess(n), n]); }
        }
    }
    if (goal !== start && prev[goal] === -1) return null;
    const cells = [];
    for (let i = goal; i !== -1; i = prev[i]) cells.push(centre(i));
    return smooth(cells.reverse());
  }

  function clearLine(a, b) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3);
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 0;
      if (!free(Math.floor((a.x + (b.x - a.x) * t) / CELL),
                Math.floor((a.y + (b.y - a.y) * t) / CELL))) return false;
    }
    return true;
  }
  function smooth(points) {
    const out = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
      let j = points.length - 1;
      while (j > i + 1 && !clearLine(points[i], points[j])) j--;
      out.push(points[j]);
      i = j;
    }
    return out;
  }

  // ---------------- agent ----------------
  const home = map.places[map.start];
  const agent = {
    x: home.x, y: home.y, face: "down", action: "idle", path: [],
    place: map.start, target: null, anim: "idle_down", since: 0,
    auto: false, waitUntil: 0,
  };
  let showGrid = new URLSearchParams(location.search).has("debug");
  const held = new Set();

  function goTo(point, place = null) {
    const path = findPath(agent, point);
    if (!path) return false;
    agent.path = path.slice(1);
    agent.target = place;
    agent.place = null;
    agent.action = "idle";
    return true;
  }
  const goToPlace = name => goTo(map.places[name], name);

  function arrive(now) {
    const place = agent.target && map.places[agent.target];
    if (place) {
      agent.place = agent.target;
      agent.face = place.face;
      agent.action = place.action;
    }
    agent.target = null;
    agent.waitUntil = now + 3500 + Math.random() * 3500;
  }

  const faceTowards = (dx, dy) => {
    agent.face = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
  };

  function keyboardStep(dt) {
    const dx = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
    const dy = (held.has("down") ? 1 : 0) - (held.has("up") ? 1 : 0);
    if (!dx && !dy) return false;
    const len = Math.hypot(dx, dy), step = SPEED * dt;
    const nx = agent.x + (dx / len) * step, ny = agent.y + (dy / len) * step;
    if (walkable(nx, agent.y)) agent.x = nx;    // axes separately, to slide along walls
    if (walkable(agent.x, ny)) agent.y = ny;
    faceTowards(dx, dy);
    agent.path = [];
    agent.target = agent.place = null;
    agent.action = "idle";
    return true;
  }

  function pathStep(dt, now) {
    if (!agent.path.length) return false;
    let step = SPEED * dt;
    while (step > 0 && agent.path.length) {
      const next = agent.path[0];
      const dx = next.x - agent.x, dy = next.y - agent.y, d = Math.hypot(dx, dy);
      if (d > 0.5) faceTowards(dx, dy);
      if (d <= step) {
        agent.x = next.x; agent.y = next.y; step -= d;
        agent.path.shift();
      } else {
        agent.x += (dx / d) * step; agent.y += (dy / d) * step; step = 0;
      }
    }
    if (!agent.path.length) arrive(now);
    return true;
  }

  function update(dt, now) {
    const moving = keyboardStep(dt) || pathStep(dt, now);
    if (!moving && agent.auto && now > agent.waitUntil) {
      const names = Object.keys(map.places).filter(n => n !== agent.place);
      goToPlace(names[Math.floor(Math.random() * names.length)]);
    }
    let anim;
    if (moving) anim = `walk_${agent.face}`;
    else if (agent.action !== "idle") anim = agent.action;
    else anim = `idle_${agent.face}`;
    if (anim !== agent.anim) { agent.anim = anim; agent.since = now; }
  }

  // ---------------- drawing ----------------
  const load = src => new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error(`cannot load ${src}`));
    img.src = src;
  });

  function draw(background, atlas, now) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(background, 0, 0);

    if (showGrid) {
      ctx.fillStyle = "rgba(0,255,120,.35)";
      for (let i = 0; i < grid.length; i++)
        if (grid[i]) ctx.fillRect((i % cols) * CELL, Math.floor(i / cols) * CELL, CELL - 1, CELL - 1);
      ctx.fillStyle = "#fff";
      for (const p of Object.values(map.places)) ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
    }

    if (agent.path.length) {
      const end = agent.path[agent.path.length - 1];
      ctx.strokeStyle = "#5ee7ff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(end.x, end.y, 12, 6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const { frameWidth: w, frameHeight: h, anchor } = meta;
    const anim = meta.animations[agent.anim];
    let frame = Math.floor(((now - agent.since) / 1000) * anim.fps);
    // power-up builds once, then holds on the full aura frames
    if (agent.anim === "charging" && frame >= anim.frames) frame = 4 + (frame % 4);
    frame %= anim.frames;

    ctx.fillStyle = "rgba(0,0,0,.35)";
    ctx.beginPath();
    ctx.ellipse(agent.x, agent.y, 18, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(atlas, frame * w, anim.row * h, w, h,
      Math.round(agent.x - anchor.x * SPRITE_SCALE), Math.round(agent.y - anchor.y * SPRITE_SCALE),
      w * SPRITE_SCALE, h * SPRITE_SCALE);
  }

  // ---------------- controls ----------------
  const panel = document.getElementById("places");
  for (const name of Object.keys(map.places)) {
    const button = Object.assign(document.createElement("button"), { textContent: name, type: "button" });
    button.onclick = () => { setAuto(false); goToPlace(name); button.blur(); };
    panel.append(button);
  }
  const autoButton = document.getElementById("auto");
  function setAuto(on) {
    agent.auto = on;
    agent.waitUntil = 0;
    autoButton.setAttribute("aria-pressed", String(on));
  }
  autoButton.onclick = () => { setAuto(!agent.auto); autoButton.blur(); };

  function act(action) {
    setAuto(false);
    agent.path = [];
    agent.target = null;
    agent.action = agent.action === action ? "idle" : action;
  }
  document.getElementById("think").onclick = e => { act("thinking"); e.target.blur(); };
  document.getElementById("charge").onclick = e => { act("charging"); e.target.blur(); };

  canvas.addEventListener("click", e => {
    const box = canvas.getBoundingClientRect();
    setAuto(false);
    goTo({ x: (e.clientX - box.left) * (map.width / box.width),
           y: (e.clientY - box.top) * (map.height / box.height) });
  });

  const KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
                 w: "up", s: "down", a: "left", d: "right" };
  addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (KEYS[key]) { held.add(KEYS[key]); setAuto(false); e.preventDefault(); }
    else if (e.repeat) return;
    else if (key === "t") act("thinking");
    else if (key === "c") act("charging");
    else if (key === "g") showGrid = !showGrid;
  });
  addEventListener("keyup", e => held.delete(KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key]));
  addEventListener("blur", () => held.clear());

  // ---------------- main loop ----------------
  const status = document.getElementById("status");
  Promise.all([load("../reference/hq_background.png"), load(`../public/assets/characters/goku/${meta.image}`)])
    .then(([background, atlas]) => {
      let last = performance.now();
      const tick = now => {
        update(Math.min((now - last) / 1000, 0.05), now);
        last = now;
        draw(background, atlas, now);
        const where = agent.target ? `heading to ${agent.target}` : agent.place || "on the floor";
        const text = `Goku — ${where} · ${agent.anim.replace("_", " ")}`;
        if (status.textContent !== text) status.textContent = text;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })
    .catch(err => { status.textContent = err.message; });

  // handy from the browser console, and for wiring up real agents later
  window.office = { agent, goToPlace, goTo, act, setAuto, findPath, places: map.places };
})();
