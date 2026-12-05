// Floor plan of reference/hq_background.png, in image pixels.
// A point is walkable when it is inside a FLOOR shape and outside every BLOCKED one.
// Shapes mark where the character's FEET may be. Press G in the page to see them.

const rect = (x1, y1, x2, y2) => ({ type: "rect", x1, y1, x2, y2 });
const poly = (...points) => ({ type: "poly", points });
const ellipse = (cx, cy, rx, ry) => ({ type: "ellipse", cx, cy, rx, ry });

window.MAP = {
  width: 1672,
  height: 941,

  floor: [
    // desk rooms along the top, then the corridor in front of them
    rect(172, 296, 330, 340), rect(352, 296, 494, 340), rect(516, 296, 668, 340),
    rect(690, 296, 852, 340), rect(906, 296, 1078, 340),
    rect(150, 334, 1100, 358),
    // central floor and the corridor below it
    rect(424, 340, 878, 668),
    rect(870, 634, 1240, 668),
    // secretary (left and right of the desk) and its door
    rect(176, 400, 236, 492), rect(360, 400, 404, 492), rect(176, 478, 404, 494),
    rect(396, 472, 440, 494),
    // meeting room and its door
    rect(176, 520, 404, 658), rect(396, 616, 440, 646),
    // entrance lobby
    rect(594, 660, 768, 928),
    // cafe and its door
    rect(150, 792, 518, 884), rect(510, 850, 600, 878),
    // break room and its door
    rect(842, 746, 1262, 878), rect(760, 840, 850, 868),
    // lounge
    rect(880, 468, 1186, 640),
    // passage to the training side (not drawn on the background)
    rect(1232, 642, 1330, 668),
    // gym, side corridors and stairs
    rect(1306, 488, 1346, 700), rect(1306, 666, 1600, 702), rect(1356, 694, 1450, 900),
    rect(1306, 480, 1462, 500), rect(1372, 360, 1444, 492),
    // training platform
    poly([1146, 252], [1214, 218], [1586, 218], [1636, 252], [1636, 310],
         [1558, 364], [1192, 364], [1142, 296]),
  ],

  blocked: [
    // AI desk ring
    ellipse(648, 500, 160, 114),
    // plants
    ellipse(158, 322, 18, 12), ellipse(361, 322, 18, 12), ellipse(533, 322, 18, 12),
    ellipse(661, 322, 18, 12), ellipse(858, 314, 18, 12), ellipse(1094, 330, 18, 12),
    ellipse(430, 436, 18, 12), ellipse(430, 570, 18, 12), ellipse(497, 650, 28, 16),
    ellipse(862, 585, 18, 14), ellipse(857, 440, 18, 14), ellipse(1064, 654, 26, 14),
    ellipse(1168, 590, 26, 30), ellipse(847, 757, 18, 14), ellipse(150, 868, 28, 16),
    ellipse(295, 872, 28, 14), ellipse(572, 778, 20, 14), ellipse(786, 778, 20, 14),
    // secretary bookshelf and desk, meeting table
    rect(180, 400, 216, 450),
    rect(236, 400, 360, 484), rect(204, 538, 354, 630),
    // cafe counter, stools and tables
    rect(140, 780, 272, 830), ellipse(335, 788, 36, 22), ellipse(460, 788, 36, 22),
    ellipse(391, 830, 36, 22),
    // lounge sofas and table
    rect(910, 468, 960, 562), rect(960, 468, 1070, 522), ellipse(1019, 555, 44, 32),
    rect(1082, 506, 1142, 600),
    // pool table, sofa, arcade, beanbag
    rect(904, 740, 1034, 814), rect(928, 826, 1052, 878), rect(1166, 740, 1228, 790),
    ellipse(1232, 830, 36, 30),
  ],

  // where the character goes for each button, and what it does on arrival
  places: {
    "Marketing":         { x: 253,  y: 310, face: "up",   action: "thinking" },
    "Research":          { x: 432,  y: 310, face: "up",   action: "thinking" },
    "CVE Analyst":       { x: 603,  y: 310, face: "up",   action: "thinking" },
    "Security Engineer": { x: 789,  y: 310, face: "up",   action: "thinking" },
    "Pen Tester":        { x: 995,  y: 310, face: "up",   action: "thinking" },
    "Secretary":         { x: 206,  y: 462, face: "right", action: "idle" },
    "Meeting Room":      { x: 280,  y: 648, face: "up",   action: "idle" },
    "AI Core":           { x: 648,  y: 636, face: "up",   action: "thinking" },
    "Lounge":            { x: 945,  y: 612, face: "down", action: "idle" },
    "Café":              { x: 228,  y: 852, face: "down", action: "idle" },
    "Break Room":        { x: 1118, y: 828, face: "down", action: "idle" },
    "Gym":               { x: 1540, y: 686, face: "right", action: "charging" },
    "Training Ground":   { x: 1388, y: 304, face: "down", action: "charging" },
    "Entrance":          { x: 680,  y: 860, face: "down", action: "idle" },
  },

  start: "Entrance",
};
