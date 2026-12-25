// Map concept adapted from RAR/ha-aqara-fp400 (MIT, see LICENSE).
const TAG = "yndx-presence-card";
const EDITOR_TAG = "yndx-presence-editor";
const GRID_SIZE = 20;
const SENSOR_WALLS = ["top", "right", "bottom", "left"];

function sensorWall(value = "top") {
  if (!SENSOR_WALLS.includes(value)) throw new Error("sensor_wall must be top, right, bottom or left");
  return value;
}

// Coordinates are always stored in the native sensor frame (radar at the top).
// Rotate only the display, and invert that rotation before storing a drawn cell.
function orientPoint([x, y], wall, limit = 100) {
  switch (wall) {
    case "right": return [limit - y, x];
    case "bottom": return [limit - x, limit - y];
    case "left": return [y, limit - x];
    default: return [x, y];
  }
}

function inverseWall(wall) {
  return wall === "right" ? "left" : wall === "left" ? "right" : wall;
}

function orientCell(cell, wall, size = GRID_SIZE) {
  const [x, y] = orientPoint([cell % size, Math.floor(cell / size)], wall, size - 1);
  return y * size + x;
}

function orientRect([left, top, right, bottom], wall) {
  const a = orientPoint([left, top], wall), b = orientPoint([right, bottom], wall);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

function orientZone(zone, wall) {
  if (wall === "top") return zone;
  const oriented = { ...zone };
  if (zone.points) oriented.points = zone.points.map(point => orientPoint(point, wall));
  if (zone.rects) oriented.rects = zone.rects.map(rect => orientRect(rect, wall));
  if (zone.cells) oriented.cells = zone.cells.map(cell => orientCell(cell, wall));
  if (zone.rect) {
    const { x, y, width, height } = zone.rect;
    const [l, t, r, b] = orientRect([x, y, x + width, y + height], wall);
    oriented.rect = { x: l, y: t, width: r - l, height: b - t };
  }
  return oriented;
}

function orientGeometry(geometry, wall) {
  if (!geometry || wall === "top") return geometry;
  const scale = geometry.scale && { ...geometry.scale };
  if (scale?.radar) scale.radar = orientPoint(scale.radar, wall);
  if (scale && (wall === "left" || wall === "right")) [scale.cell_x, scale.cell_y] = [scale.cell_y, scale.cell_x];
  return { ...geometry, scale,
    boundary: geometry.boundary?.map(point => orientPoint(point, wall)),
    zones: geometry.zones?.map(zone => ({ ...zone, ...(zone.points ? { points: zone.points.map(point => orientPoint(point, wall)) } : {}),
      ...(zone.rects ? { rects: zone.rects.map(rect => orientRect(rect, wall)) } : {}),
    })),
  };
}
const CELL_SIZE = 100 / GRID_SIZE;
const RECT_KEYS = ["x", "y", "width", "height"];
const ZONE_KEYS = ["zone_1", "zone_2", "zone_3", "zone_4", "zone_5"];
const ZONE_COLORS = ["#528bff", "#30b981", "#f0ac39", "#ac79eb", "#ec7188"];
const LABELS = {
  en: {
    room: "Whole room", on: "Occupied", off: "Clear",
    unavailable: "Unavailable", zone: "Zone", map: "Room map",
    targets: "Live targets", shortTargets: "Targets",
    device: "Device", start: "Start tracking", stop: "Stop tracking", live: "Tracking on",
    external: "Tracking started in another app", idle: "Tracking off",
    stopping: "Stopping…", changing: "Updating…", trackError: "Could not change tracking",
    selectDevice: "Select a YNDX-00525 device in the card editor.",
    loading: "Loading Matter sensors…", noSensors: "No room occupancy sensor found for this device.",
  },
  ru: {
    room: "Вся комната", on: "Есть люди", off: "Свободно",
    unavailable: "Нет данных", zone: "Зона", map: "Карта комнаты",
    targets: "Цели в реальном времени", shortTargets: "Целей",
    device: "Устройство", start: "Включить трекинг", stop: "Остановить трекинг", live: "Трекинг включён",
    external: "Трекинг запущен в другом приложении", idle: "Трекинг выключен",
    stopping: "Останавливается…", changing: "Обновление…", trackError: "Не удалось изменить трекинг",
    selectDevice: "Выберите YNDX-00525 в редакторе карточки.",
    loading: "Загружаем сенсоры Matter…", noSensors: "У этого устройства не найден сенсор присутствия в комнате.",
  },
};

function isBinarySensor(entity) {
  return typeof entity === "string" && /^binary_sensor\.[a-z0-9_]+$/.test(entity);
}

function normalizeColor(color, index) {
  if (color === undefined) return undefined;
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) {
    throw new Error(`Zone ${index + 1} color must be a #RRGGBB hex color`);
  }
  return color.toLowerCase();
}

function zoneColor(zone, index) {
  return zone?.color ?? ZONE_COLORS[index];
}

function normalizeZone(zone, index) {
  if (!isBinarySensor(zone?.entity)) {
    throw new Error(`zones[${index}].entity must be a binary_sensor`);
  }
  return { entity: zone.entity, name: zone.name, color: normalizeColor(zone.color, index), rect: normalizeRect(zone.rect, index) };
}

function normalizeRect(rect, index) {
  if (rect === undefined) return undefined;
  if (
    !rect || RECT_KEYS.some((key) => !Number.isFinite(rect[key])) ||
    rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
    rect.x + rect.width > 100 || rect.y + rect.height > 100
  ) {
    throw new Error(`zones[${index}].rect must fit inside the map (0–100%)`);
  }
  return { ...rect };
}

function zoneLayout(zone, index) {
  const { name, hidden, cells, color, ...position } = zone ?? {};
  if (cells !== undefined && (!Array.isArray(cells) || cells.some(
    (cell) => !Number.isInteger(cell) || cell < 0 || cell >= GRID_SIZE ** 2,
  ))) throw new Error(`Invalid map cells for zone ${index + 1}`);
  const rect = RECT_KEYS.every((coordinate) => Number.isFinite(position[coordinate]))
    ? Object.fromEntries(RECT_KEYS.map((coordinate) => [coordinate, position[coordinate]]))
    : undefined;
  return { index, name, hidden, cells, color: normalizeColor(color, index), rect: cells === undefined ? normalizeRect(rect, index) : undefined };
}

function positionFor(cell) {
  return { x: cell % GRID_SIZE * CELL_SIZE, y: Math.floor(cell / GRID_SIZE) * CELL_SIZE };
}

function layoutCells(zone) {
  if (zone.cells) return new Set(zone.cells);
  const cells = new Set();
  if (!zone.rect) return cells;
  const { x, y, width, height } = zone.rect;
  for (let cell = 0; cell < GRID_SIZE ** 2; cell++) {
    const position = positionFor(cell);
    if (position.x < x + width && position.x + CELL_SIZE > x &&
        position.y < y + height && position.y + CELL_SIZE > y) cells.add(cell);
  }
  return cells;
}

function createMapCell(cell, index, state, color = ZONE_COLORS[index]) {
  const square = create("span", "map-cell");
  const { x, y } = positionFor(cell);
  Object.assign(square.style, { left: `${x}%`, top: `${y}%`, width: `${CELL_SIZE}%`, height: `${CELL_SIZE}%` });
  square.style.setProperty("--zone-color", color);
  square.dataset.state = state;
  return square;
}

function matterDevices(hass) {
  return Object.values(hass?.devices ?? {}).filter(
    (device) => device.model === "YNDX-00525" && !device.disabled_by &&
      device.identifiers?.some(([domain]) => domain === "matter"),
  );
}

function bindMatterEntities(entries, device) {
  const binding = { zones: {}, names: {} };
  for (const entry of Object.values(entries ?? {})) {
    if (!entry || entry.device_id !== device || entry.platform !== "matter" || entry.disabled_by) continue;
    const occupancy = entry.unique_id?.match(/-([1-6])-OccupancySensor-1030-0$/);
    if (occupancy && isBinarySensor(entry.entity_id)) {
      const endpoint = Number(occupancy[1]);
      if (endpoint === 1) binding.entity = entry.entity_id;
      else {
        binding.zones[endpoint - 2] = entry.entity_id;
        binding.names[endpoint - 2] = entry.name;
      }
    }
    if (entry.unique_id?.endsWith("-1-LightSensor-1024-0") && entry.entity_id.startsWith("sensor.")) {
      binding.illuminance = entry.entity_id;
    }
  }
  return binding;
}

function create(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function stateOf(hass, entity) {
  const state = hass.states[entity]?.state;
  return state === "on" || state === "off" ? state : "unavailable";
}

function polygonArea(points, color, state, className = "imported-shape") {
  const shape = create("span", className);
  shape.style.clipPath = `polygon(${points.map(([x, y]) => `${x}% ${y}%`).join(", ")})`;
  if (color) shape.style.setProperty("--zone-color", color);
  if (state) shape.dataset.state = state;
  return shape;
}

// Use the widest interior span through the middle, including for concave zones.
function polygonLabelPosition(points) {
  const heights = points.map(([, y]) => y);
  const y = (Math.min(...heights) + Math.max(...heights)) / 2;
  const crossings = [];
  for (const [i, [x1, y1]] of points.entries()) {
    const [x2, y2] = points[(i + 1) % points.length];
    if ((y1 > y) !== (y2 > y)) crossings.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
  }
  crossings.sort((a, b) => a - b);
  let width = 0;
  let position;
  for (let i = 1; i < crossings.length; i += 2) {
    const span = crossings[i] - crossings[i - 1];
    if (span > width) {
      width = span;
      position = [(crossings[i] + crossings[i - 1]) / 2, y];
    }
  }
  return position;
}

// Matter represents a painted zone as vertical strips. Merge the horizontal
// intervals through its middle rather than anchoring a label to a single strip.
function rectsLabelPosition(rects) {
  if (!rects.length) return;
  const edges = [...new Set(rects.flatMap(([, top, , bottom]) => [top, bottom]))].sort((a, b) => a - b);
  const middleY = (edges[0] + edges[edges.length - 1]) / 2;
  const middleX = (Math.min(...rects.map(([left]) => left)) +
    Math.max(...rects.map(([, , right]) => right))) / 2;
  const spansAt = (y) => {
    const intervals = rects.filter(([, top, , bottom]) => top <= y && y < bottom)
      .map(([left, , right]) => [left, right]).sort((a, b) => a[0] - b[0]);
    const spans = [];
    for (const [left, right] of intervals) {
      const last = spans[spans.length - 1];
      if (last && left <= last[1] + 1e-6) last[1] = Math.max(last[1], right);
      else spans.push([left, right]);
    }
    return spans;
  };
  // If the centre falls in a gap, choose the nearest occupied horizontal band.
  let y = middleY;
  let spans = spansAt(y);
  if (!spans.length) {
    const bands = edges.slice(1).map((edge, i) => (edge + edges[i]) / 2)
      .sort((a, b) => Math.abs(a - middleY) - Math.abs(b - middleY));
    for (const band of bands) {
      spans = spansAt(band);
      if (spans.length) {
        y = band;
        break;
      }
    }
  }
  if (!spans.length) return;
  const midpoint = ([left, right]) => (left + right) / 2;
  spans.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]) ||
    Math.abs(midpoint(a) - middleX) - Math.abs(midpoint(b) - middleX));
  return [midpoint(spans[0]), y];
}

function cellLabelPosition(cells) {
  return rectsLabelPosition(cells.map((cell) => {
    const { x, y } = positionFor(cell);
    return [x, y, x + CELL_SIZE, y + CELL_SIZE];
  }));
}

function placeMapLabel(map, label, position) {
  if (!position) return;
  const [x, y] = position;
  label.style.left = `${x}%`;
  label.style.top = `${y}%`;
  // Percent translations are relative to the label itself, not the map.
  label.style.transform = "translate(-50%, -50%)";
  // Keep the label centered even close to the map edge; truncate long names.
  label.style.maxWidth = `${Math.max(0, 2 * Math.min(x, 100 - x))}%`;
  map.append(label);
}

function occupiedOutline(parts, index) {
  const svgNode = (tag) => document.createElementNS("http://www.w3.org/2000/svg", tag);
  const svg = svgNode("svg");
  svg.setAttribute("class", "occupied-outline");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");

  // Subtract the interior of the combined shape so adjoining cells share one outline.
  const filter = svgNode("filter");
  filter.id = `occupied-edge-${index}`;
  const inset = svgNode("feMorphology");
  inset.setAttribute("operator", "erode");
  inset.setAttribute("radius", "0.85");
  const edge = svgNode("feComposite");
  edge.setAttribute("in", "SourceGraphic");
  edge.setAttribute("in2", "inset");
  edge.setAttribute("operator", "out");
  inset.setAttribute("result", "inset");
  filter.append(inset, edge);
  const path = svgNode("path");
  path.setAttribute("d", parts.map((points) => "M" + points.map((p) => p.join(",")).join(" L") + " Z").join(" "));
  path.setAttribute("filter", `url(#${filter.id})`);
  svg.append(filter, path);
  return svg;
}

function rectPoints(left, top, right, bottom) {
  return [[left, top], [right, top], [right, bottom], [left, bottom]];
}

function polygonOutline(points, className = "monitoring-outline") {
  const outline = create("span", className);
  for (const [index, [x, y]] of points.entries()) {
    const [nextX, nextY] = points[(index + 1) % points.length];
    const dx = nextX - x;
    const dy = nextY - y;
    const edge = create("span", "monitoring-edge");
    Object.assign(edge.style, {
      left: `${x}%`,
      top: `${y}%`,
      width: `${Math.hypot(dx, dy)}%`,
      transform: `rotate(${Math.atan2(dy, dx)}rad)`,
    });
    outline.append(edge);
  }
  return outline;
}

function isExclusion(zone) {
  return ["presence.zones.types.noise", "presence.zones.types.exclusion"].includes(zone.type);
}

function addCoverage(grid, boundary) {
  if (!boundary?.length) return;
  grid.classList.add("has-coverage");
  grid.append(polygonArea(boundary, undefined, undefined, "map-boundary"), polygonOutline(boundary));
}

function addScale(frame, map, scale, wall = "top") {
  frame.dataset.sensorWall = wall;
  if (!scale?.depth_m) return;
  const ruler = create("div", "depth-ruler");
  ruler.setAttribute("aria-hidden", "true");
  const step = Math.max(1, Math.ceil(scale.depth_m / 9));
  for (let distance = step; distance <= scale.depth_m; distance += step) {
    const tick = create("span", "", `${distance} m`);
    const at = 100 * distance / scale.depth_m;
    if (wall === "right" || wall === "left") {
      tick.style.left = `${wall === "right" ? 100 - at : at}%`;
      if (at === 100) tick.dataset.edge = wall === "right" ? "start" : "end";
    } else tick.style.top = `${wall === "bottom" ? 100 - at : at}%`;
    ruler.append(tick);
  }
  frame.append(ruler);
  if (scale.cell_x > 0 && scale.cell_y > 0) {
    map.style.setProperty("--radar-grid-size", `${scale.cell_x}% ${scale.cell_y}%`);
  }
}

const DISPLAY_MODES = ["auto", "compact", "full"];
const COMPACT_STYLES = `
  .zone-list { display: none; }
  .map-frame { max-width: none; margin-inline: 0; }
  .radar-edit header { gap: 6px; align-items: center; }
  .radar-edit .radar-tools { gap: 5px; margin-block: 6px; }
  .radar-edit .radar-tools:has(.summary) .summary { flex-basis: auto; }
  .radar-edit .radar-tools:has(.summary) button { flex: 0 1 auto; }
  .radar-edit .tracking-control { font-size: .84rem; padding: 5px 8px; }
  .radar-edit .radar-tools select { padding: 6px; }
  .radar-edit .tracking-status { min-height: 0; margin-top: 4px; font-size: .82rem; }
  /* Leave room for the editor's controls and status below its square grid. */
  .radar-edit .radar-grid {
    width: 100%; margin-inline: auto;
    max-width: clamp(192px, calc(var(--panel-usable-height, 100dvh) - var(--editor-overhead, 260px) - 18px), 320px);
  }
  .map-zone-name, .occupied-outline { display: block; }
  .area[data-state="on"] {
    border-color: var(--occupied-outline-color);
    box-shadow: inset 0 0 0 1px var(--occupied-outline-color);
  }
  .area span { padding: 1px 4px; border-radius: 4px; background: var(--card-background-color, white); }
  .map-zone-name[data-state="on"], .area[data-state="on"] span {
    background: #186637; color: white; font-weight: 600;
  }
  .radar-heading { gap: 8px; }
    .radar-heading > div:first-child { flex-basis: 100px; }
    .radar-heading > button { font-size: .84rem; padding-inline: 8px; }
    .radar-status .header-actions { flex-wrap: nowrap; flex-shrink: 0; align-items: center; gap: 12px; white-space: nowrap; }
    .radar-status .device-link, .radar-status .edit-zones { padding-block: 4px; }
    .room-prefix, .radar-status .wide-status { display: none; }
    .radar-status .compact-status { display: inline; }
    .radar-status { margin-top: 10px; }
    .radar-status .tracking-status { font-size: .84rem; flex-basis: 95px; }
`;

const STYLES = `
  ha-card { display: block; padding: 18px; container-type: inline-size; }
  header { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; flex-wrap: wrap; }
  h2 { font-size: 1.15rem; line-height: 1.4; margin: 0; }
  .summary { color: var(--secondary-text-color); font-size: .9rem; }
  .source { color: var(--secondary-text-color); border-radius: 999px; padding: 5px 10px;
    background: var(--secondary-background-color); font-size: .78rem; }
  .header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .device-link { color: var(--primary-color); padding: 6px 0; text-decoration: none; }
  .device-link:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .tracking-control { font: inherit; color: var(--primary-text-color); padding: 6px 10px; cursor: pointer;
    background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 7px; }
  .tracking-control[aria-pressed="true"] { border-color: var(--primary-color); }
  .tracking-control:disabled { opacity: .6; cursor: default; }
  .tracking-status { margin-top: 5px; color: var(--secondary-text-color); font-size: .9rem; }
  .tracking-status[data-error="true"] { color: var(--error-color, #b83f4a); }
  .map-frame { display: flex; max-width: 430px; margin: 10px auto 0; }
  .map-plot { position: relative; flex: 1; min-width: 0; }
  .map-frame .map { margin-top: 0; aspect-ratio: 1; }
  .radar-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; margin: 10px 0; }
  .radar-edit { container-type: inline-size; }
  @container (max-width: 365px) {
    .radar-tools:has(.summary) .summary { flex-basis: 100%; }
    .radar-tools:has(.summary) button { flex: 1; padding-inline: 5px; }
  }
  .radar-tools .summary { margin-inline-end: auto; }
  .radar-tools select { color: var(--primary-text-color); font: inherit; background: var(--card-background-color);
    border: 1px solid var(--divider-color); border-radius: 8px; padding: 8px; min-width: 0; flex: 1 1 150px; }
  .radar-tools .primary { flex: 1; background: var(--primary-color); color: var(--text-primary-color,white); }
  .radar-tools .danger { color: var(--error-color,#ce3344); }
  .radar-grid { position: relative; display: grid; grid-template: repeat(16, 1fr) / repeat(16, 1fr);
    aspect-ratio: 1; touch-action: none; user-select: none; cursor: crosshair; isolation: isolate;
    border-radius: 10px; box-shadow: inset 0 0 0 1px var(--divider-color); }
  .tile { pointer-events: none; position: relative; }
  .tile.painted { box-shadow: inset 0 0 0 .5px var(--divider-color); }
  .radar-grid:focus-visible .cursor { outline: 2px solid var(--primary-text-color); outline-offset: -2px; }
  .radar-edit .tracking-status { min-height: 2.4em; }
  .radar-status { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: center; margin-top: 6px; }
  .radar-status .tracking-status { flex: 1 1 115px; overflow-wrap: anywhere; margin-top: 0; }
  .radar-status .header-actions { margin-inline-start: auto; gap: 0 14px; justify-content: flex-end; }
  .compact-status { display: none; }
  .radar-heading { align-items: center; }
  .radar-heading > div:first-child { flex: 1 1 120px; overflow-wrap: anywhere; }
  .radar-heading > button { margin-inline-start: auto; }
  .edit-zones { flex-shrink: 0; padding: 5px 0; background: none; border: 0; color: var(--primary-color); }
  ha-card[data-display-mode="compact"] {
    box-sizing: border-box; max-width: 420px; margin-inline: auto; padding: 12px;
    ${COMPACT_STYLES}
  }
  ha-card[data-display-mode="auto"] {
    @container (max-width: 375px) { ${COMPACT_STYLES} }
  }
  .depth-ruler { width: 40px; position: relative; flex: 0 0 40px;
    color: var(--secondary-text-color); font-size: .78rem; }
  .depth-ruler span { position: absolute; right: 7px; transform: translateY(-55%); white-space: nowrap; }
  .map-frame[data-sensor-wall="bottom"] { flex-direction: row-reverse; }
  .map-frame[data-sensor-wall="bottom"] .depth-ruler span { right: auto; left: 7px; }
  .map-frame[data-sensor-wall="right"], .map-frame[data-sensor-wall="left"] { flex-direction: column; }
  .map-frame[data-sensor-wall="left"] { flex-direction: column-reverse; }
  .map-frame:is([data-sensor-wall="right"], [data-sensor-wall="left"]) .depth-ruler { width: auto; flex: 0 0 23px; }
  .map-frame:is([data-sensor-wall="right"], [data-sensor-wall="left"]) .depth-ruler span {
    right: auto; top: 0; transform: translateX(-50%); }
  .map-frame[data-sensor-wall="left"] .depth-ruler span { top: 7px; }
  .map-frame:is([data-sensor-wall="right"], [data-sensor-wall="left"]) .depth-ruler span[data-edge="end"] { transform: translateX(-100%); }
  .map-frame:is([data-sensor-wall="right"], [data-sensor-wall="left"]) .depth-ruler span[data-edge="start"] { transform: none; }
  .map {
    position: relative; aspect-ratio: 4 / 3; margin-top: 16px; overflow: hidden;
    border: 1px solid var(--divider-color); border-radius: 12px;
  }
  .map-cell { position: absolute; pointer-events: none; background: var(--zone-color); opacity: .38; }
  .map-cell[data-state="on"], .map-cell[data-state="selected"] { opacity: .85; }
  .map-cell[data-state="unavailable"] { opacity: .16; }
  .imported-shape { position: absolute; inset: 0; pointer-events: none; background: var(--zone-color); opacity: .38; }
  .imported-shape[data-state="on"] { opacity: .85; }
  .imported-shape[data-state="unavailable"] { opacity: .2; }
  .radar-grid { --radar-grid-size: 6.25% 6.25%; }
  .map::before, .radar-grid::before, .map-boundary {
    position: absolute; inset: 0; pointer-events: none;
    background-color: var(--secondary-background-color, #eee);
    background-image:
      linear-gradient(to right, var(--divider-color) 1px, transparent 1px),
      linear-gradient(to bottom, var(--divider-color) 1px, transparent 1px);
    background-size: var(--radar-grid-size, ${CELL_SIZE}% ${CELL_SIZE}%);
  }
  .map::before, .radar-grid::before { content: ""; border-radius: inherit; }
  .has-coverage::before { background-color: transparent; opacity: .32; }
  .monitoring-outline, .exclusion-outline { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
  .monitoring-edge { position: absolute; height: 0; transform-origin: left center;
    border-top: 1px dashed var(--secondary-text-color); opacity: .8; }
  .exclusion-outline .monitoring-edge { border-top: 2px solid var(--error-color, #d65b69); }
  .radar-marker { position: absolute; z-index: 2; width: 13px; height: 13px; pointer-events: none;
    transform: translate(-50%, -50%); border-radius: 50%; background: var(--secondary-text-color);
    box-shadow: 0 0 0 4px var(--card-background-color); }
  .live-targets { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
  .live-target { position: absolute; width: 14px; height: 14px; border-radius: 50%;
    transform: translate(-50%, -50%); background: var(--primary-color, #8159ff);
    box-shadow: 0 0 0 4px var(--card-background-color); }
  .map { --occupied-outline-color: #9ce8af; }
  .occupied-outline {
    display: none; position: absolute; inset: 0; width: 100%; height: 100%;
    pointer-events: none; fill: var(--occupied-outline-color);
  }
  .map-zone-name {
    display: none; position: absolute; z-index: 1; width: max-content; max-width: 100%; box-sizing: border-box;
    overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border: 0; border-radius: 4px;
    padding: 1px 4px; background: var(--card-background-color, white);
    color: var(--primary-text-color, #222); font: inherit; font-size: .75rem;
  }
  button.map-zone-name { cursor: pointer; }
  .area {
    position: absolute; box-sizing: border-box; padding: 4px; overflow: hidden;
    display: grid; place-items: center; border: 2px solid var(--secondary-text-color);
    border-radius: 5px; background: color-mix(in srgb, var(--zone-color, var(--card-background-color)) 38%, var(--card-background-color));
    color: var(--primary-text-color); font: inherit; cursor: pointer;
  }
  .area[data-state="on"] {
    border-color: var(--success-color, #22804a);
    box-shadow: inset 0 0 0 2px var(--success-color, #22804a);
    background: color-mix(in srgb, var(--zone-color, var(--success-color, #22804a)) 22%, var(--card-background-color));
  }
  .area[data-custom-color="true"][data-state="on"] {
    background: color-mix(in srgb, var(--zone-color) 85%, var(--card-background-color));
  }
  .area[data-state="unavailable"] { border-style: dashed; }
  .area span { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  ul { margin: 14px 0 0; padding: 0; list-style: none; }
  li + li { border-top: 1px solid var(--divider-color); }
  .zone {
    width: 100%; display: flex; justify-content: space-between; gap: 12px;
    align-items: baseline; padding: 8px 0; background: none; border: 0;
    color: var(--primary-text-color); font: inherit; text-align: start; cursor: pointer;
  }
  .zone-state { flex-shrink: 0; color: var(--secondary-text-color); }
  .zone-label { display: inline-flex; min-width: 0; overflow-wrap: anywhere; gap: 8px; align-items: baseline; }
  .zone-dot { display: inline-block; flex: 0 0 9px; width: 9px; height: 9px; border-radius: 50%; }
  [data-state="on"] > .zone-state { color: var(--success-color, #22804a); font-weight: 600; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
`;

const ZONE_TEXT = {
  ru: {
    edit: "Изменить зоны", close: "Готово", reload: "Обновить", empty: "Свободный слот",
    enabled: "Включена", disabled: "Отключена", enable: "Включить", disable: "Отключить",
    create: "Создать зону", update: "Сохранить на датчике", delete: "Удалить", clear: "Очистить",
    undo: "Отменить", undoHint: "Отменить последнее изменение",
    discard: "Сбросить", discardHint: "Вернуть сохранённую форму зоны", cancel: "Отмена", pending: "Проверяем датчик…",
    saved: "Подтверждено датчиком", confirm: "Удалить с датчика?", cells: "Клеток",
    choose: "Зона датчика", draw: "Проведите по пустым клеткам, чтобы рисовать, или по закрашенным, чтобы стирать.",
    readonly: "Этот тип зоны доступен только для просмотра.", dirty: "Есть несохранённые изменения",
    offline: "Нет ответа от датчика. Проверьте подключение Matter.",
    unauthorized: "Нет прав на управление этим датчиком.",
    incomplete: "Датчик вернул неполную карту.", grid: "Для записи нужна сетка датчика 16 × 16.",
    conflict: "Карта изменилась. Обновите её перед записью.",
    preload: "Проверьте, что в Matter Server загружен yndx-tracking-model.mjs с командами зон.",
    unverified: "Запись не подтверждена. Обновите карту и проверьте зону.",
    refresh: "Загрузить карту заново и сбросить рисунок?",
  },
  en: {
    edit: "Edit zones", close: "Done", reload: "Refresh", empty: "Empty slot",
    enabled: "Enabled", disabled: "Disabled", enable: "Enable", disable: "Disable",
    create: "Create zone", update: "Save to radar", delete: "Delete", clear: "Clear",
    undo: "Undo", undoHint: "Undo the last change",
    discard: "Reset", discardHint: "Restore the saved zone shape", cancel: "Cancel", pending: "Checking radar…",
    saved: "Verified on radar", confirm: "Delete from radar?", cells: "Cells",
    choose: "Radar zone", draw: "Drag from an empty cell to draw or from a painted cell to erase.",
    readonly: "This zone type is read-only.", dirty: "Unsaved changes",
    offline: "Radar unavailable. Check the Matter connection.",
    unauthorized: "You do not have permission to control this radar.",
    incomplete: "The radar returned an incomplete map.", grid: "Writing requires a 16 × 16 radar grid.",
    conflict: "Map changed. Refresh before writing.",
    preload: "Load yndx-tracking-model.mjs with zone commands in Matter Server.",
    unverified: "Write not confirmed. Refresh and check the zone.",
    refresh: "Reload the radar map and discard your drawing?",
  },
};

function control(text, action, style = "") {
  const button = create("button", "tracking-control " + style, text);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

// Independent of Lovelace's optional 20 × 20 display-only layout.
class RadarZoneEditor {
  constructor(owner, title, labels, t) {
    this.owner = owner;
    this.device = owner.config.device;
    this.labels = labels;
    this.t = t;
    this.title = title;
    this.index = 0;
    this.history = [];
    this.cells = new Set();
    this.root = create("section", "radar-edit");
    owner.card.replaceChildren(this.root);
    this.observeSize();
  }

  observeSize() {
    if (this.sizeObserver || !this.root.isConnected) return;
    this.sizeObserver = new ResizeObserver(() => this.fitGrid());
    this.sizeObserver.observe(this.root);
    this.fitGrid();
  }

  stopObservingSize() {
    this.sizeObserver?.disconnect();
    this.sizeObserver = undefined;
  }

  fitGrid() {
    if (!this.grid?.isConnected || !this.root.isConnected) return;
    // Measure the chrome, not the content grid. This remains stable while the
    // grid itself resizes and allows updated messages/toolbar wrapping to fit.
    const overhead = Math.ceil(this.owner.card.getBoundingClientRect().height - this.grid.getBoundingClientRect().height);
    const value = `${Math.max(0, overhead)}px`;
    if (this.root.style.getPropertyValue("--editor-overhead") !== value) {
      this.root.style.setProperty("--editor-overhead", value);
    }
  }

  get slot() { return this.data?.slots[this.index]; }
  get dirty() {
    return !!this.slot && (this.cells.size !== this.slot.cells.length ||
      this.slot.cells.some((c) => !this.cells.has(c)));
  }

  name(index) {
    const name = this.owner.zoneLabel(index, this.owner.config.zones[index]?.name);
    return name ? name + " · №" + (index + 1) : this.labels.zone + " " + (index + 1);
  }

  refreshNames() {
    if (!this.picker || !this.slot) return;
    this.data.slots.forEach((s, i) => {
      const state = s.empty ? this.t.empty : s.enabled ? this.t.enabled : this.t.disabled;
      const text = this.name(i) + " · " + state;
      if (this.picker.options[i].text !== text) this.picker.options[i].text = text;
    });
    const label = this.name(this.index) + ". " + this.t.draw;
    if (this.grid.getAttribute("aria-label") !== label) this.grid.setAttribute("aria-label", label);
  }

  select(index) {
    this.index = index;
    this.cells = new Set(this.slot.cells);
    this.history = [];
    this.cursor = this.slot.cells[0] ?? 8;
    this.stroke = null;
    if (!this.blocked) this.notice = "";
    if (!this.busy) this.render();
  }

  async request(operation) {
    if (this.busy || this.owner.zoneEditor !== this || (operation && this.blocked)) return;
    const message = { type: "yndx_presence/zones", device_id: this.device };
    if (operation) {
      message.operation = operation;
      message.endpoint = this.slot.endpoint;
      message.revision = this.data.revision;
      if (operation === "create" || operation === "update") message.cells = [...this.cells];
    }
    this.busy = true;
    this.stroke = null;
    this.notice = "";
    this.render();
    try {
      const result = await this.owner.home.callWS(message);
      if (this.owner.zoneEditor !== this) return;
      this.data = result;
      for (const slot of result.slots) {
        if (slot.empty) this.owner.importedNames?.delete(slot.endpoint);
      }
      this.owner.radarMap = result.map;
      this.blocked = false;
      this.select(this.index);
      if (operation) this.notice = this.t.saved;
    } catch (error) {
      this.notice = this.t[error?.code] || (operation ? this.t.unverified : this.t.offline);
      this.blocked = true;
    } finally {
      this.busy = false;
      if (this.owner.zoneEditor === this) this.render();
    }
  }

  render() {
    const { t, slot } = this;
    const top = create("header");
    const title = create("div");
    title.append(create("h2", "", this.title), create("div", "summary", t.choose + " · Matter"));
    const tools = create("div", "header-actions");
    const reload = control(t.reload, () => {
      if (!this.dirty || window.confirm(t.refresh)) this.request();
    });
    this.close = control(t.close, () => this.owner.closeZones());
    reload.disabled = this.close.disabled = this.busy;
    tools.append(reload, this.close);
    top.append(title, tools);
    this.root.replaceChildren(top);
    this.info = create("div", "tracking-status", this.busy ? t.pending : this.notice);
    this.info.setAttribute("role", "status");
    this.info.dataset.error = String(!!this.blocked);
    if (!slot) { this.root.append(this.info); return; }

    this.picker = create("select");
    this.picker.setAttribute("aria-label", t.choose);
    this.data.slots.forEach((_, i) => this.picker.add(new Option("", i)));
    this.picker.value = String(this.index);
    this.picker.onchange = () => this.select(Number(this.picker.value));
    this.picker.style.borderInlineStart = "5px solid " + zoneColor(this.owner.config.zones[this.index], this.index);
    const row = create("div", "radar-tools");
    this.toggle = control(slot.enabled ? t.disable : t.enable, () => this.request(slot.enabled ? "disable" : "enable"));
    row.append(this.picker);
    if (!slot.empty && slot.editable) row.append(this.toggle);
    this.root.append(row);
    this.grid = create("div", "radar-grid");
    this.grid.setAttribute("role", "group");
    this.refreshNames();
    this.grid.tabIndex = slot.editable ? 0 : -1;
    this.grid.dir = "ltr";
    const { boundary, scale, zones } = orientGeometry(this.data.map, this.owner.config.sensor_wall);
    addCoverage(this.grid, boundary);
    for (const zone of zones) {
      if (zone.points?.length && zone.endpoint) this.grid.append(polygonArea(zone.points, zoneColor(this.owner.config.zones[zone.endpoint - 2], zone.endpoint - 2)));
    }
    this.tiles = Array.from({length: 256}, () => create("span", "tile"));
    this.grid.append(...this.tiles);
    if (scale.radar) {
      const marker = create("span", "radar-marker");
      marker.style.left = scale.radar[0] + "%";
      marker.style.top = scale.radar[1] + "%";
      this.grid.append(marker);
    }
    this.root.append(this.grid);
    const toolbar = create("div", "radar-tools");
    this.count = create("span", "summary");
    this.undo = control(t.undo, () => { this.cells = this.history.pop(); this.changed(); });
    this.clear = control(t.clear, () => { this.remember(); this.cells.clear(); this.changed(); });
    this.reset = control(t.discard, () => this.select(this.index));
    this.undo.title = t.undoHint;
    this.reset.title = t.discardHint;
    toolbar.append(this.count, this.undo, this.clear, this.reset);
    const bottom = create("div", "radar-tools");
    this.save = control(slot.empty ? t.create : t.update, () => this.request(slot.empty ? "create" : "update"), "primary");
    this.remove = control(t.delete, () => {
      if (window.confirm(this.name(this.index) + " · " + t.confirm)) this.request("delete");
    }, "danger");
    bottom.append(this.save);
    if (!slot.empty) bottom.append(this.remove);
    if (slot.editable) {
      this.root.append(toolbar, bottom);
      if (!this.busy && !this.blocked) this.bindGrid();
    }
    this.root.append(this.info);
    this.paint();
    this.fitGrid();
  }

  paint() {
    const locked = this.busy || this.blocked || !this.slot.editable;
    this.close.disabled = this.busy || this.dirty;
    this.picker.disabled = this.close.disabled || this.blocked;
    this.save.disabled = locked || !this.dirty || !this.cells.size;
    this.toggle.disabled = this.remove.disabled = locked || this.dirty;
    this.undo.disabled = this.busy || !this.history.length;
    this.clear.disabled = locked || !this.cells.size;
    this.reset.disabled = this.busy || !this.dirty;
    this.count.textContent = this.t.cells + " · " + this.cells.size;
    this.info.textContent = this.busy ? this.t.pending : this.notice ||
      (!this.slot.editable ? this.t.readonly : this.dirty ? this.t.dirty : this.t.draw);
    const colors = new Map();
    for (const [i, slot] of this.data.slots.entries()) {
      if (i !== this.index) for (const cell of slot.cells) colors.set(cell, zoneColor(this.owner.config.zones[i], i));
    }
    this.tiles.forEach((tile, visualCell) => {
      const cell = orientCell(visualCell, inverseWall(this.owner.config.sensor_wall), 16);
      const selected = this.cells.has(cell);
      tile.classList.toggle("painted", selected || colors.has(cell));
      tile.style.backgroundColor = selected ? zoneColor(this.owner.config.zones[this.index], this.index) : colors.get(cell) || "";
      tile.style.opacity = !selected && colors.has(cell) ? ".32" : "1";
      tile.classList.toggle("cursor", cell === this.cursor);
    });
  }

  changed() {
    if (!this.blocked) this.notice = "";
    this.paint();
  }

  remember() {
    if (this.history.length >= 50) this.history.shift();
    this.history.push(new Set(this.cells));
  }

  bindGrid() {
    const grid = this.grid;
    const point = (event) => {
      const rect = grid.getBoundingClientRect();
      const x = Math.floor((event.clientX - rect.left) * 16 / rect.width);
      const y = Math.floor((event.clientY - rect.top) * 16 / rect.height);
      return x >= 0 && x < 16 && y >= 0 && y < 16
        ? orientPoint([x, y], inverseWall(this.owner.config.sensor_wall), 15) : null;
    };
    const draw = (event) => {
      const p = point(event);
      if (!p || event.pointerId !== this.stroke?.id) return;
      const [x, y] = this.stroke.last;
      const dx = p[0] - x, dy = p[1] - y;
      const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
      for (let i = 1; i <= steps; i++) {
        const c = Math.round(x + dx * i / steps) + 16 * Math.round(y + dy * i / steps);
        if (this.stroke.erase) this.cells.delete(c); else this.cells.add(c);
      }
      this.stroke.last = p;
      this.changed();
    };
    grid.onpointerdown = (event) => {
      const p = point(event);
      if (!p || event.button !== 0 || this.stroke) return;
      grid.setPointerCapture(event.pointerId);
      this.remember();
      this.stroke = { id: event.pointerId, last: p, erase: this.cells.has(p[0] + 16 * p[1]) };
      draw(event);
    };
    grid.onpointermove = draw;
    grid.onpointerup = (e) => {
      draw(e);
      if (this.stroke?.id === e.pointerId) this.stroke = null;
    };
    grid.onpointercancel = grid.onlostpointercapture = (e) => {
      if (this.stroke?.id === e.pointerId) this.stroke = null;
    };
    grid.onkeydown = (e) => {
      const wall = this.owner.config.sensor_wall;
      const visualCell = orientCell(this.cursor, wall, 16);
      const x = visualCell % 16;
      const delta = {ArrowUp: -16, ArrowDown: 16, ArrowLeft: x ? -1 : 0, ArrowRight: x < 15 ? 1 : 0};
      if (e.key === " " || e.key === "Enter") {
        this.remember();
        if (!this.cells.delete(this.cursor)) this.cells.add(this.cursor);
      } else if (Object.hasOwn(delta, e.key)) {
        const next = visualCell + delta[e.key];
        if (next >= 0 && next < 256) this.cursor = orientCell(next, inverseWall(wall), 16);
      } else return;
      e.preventDefault();
      this.changed();
    };
  }
}

// Both the dashboard and the card settings use the same endpoint-to-entity mapping.
class MatterDeviceElement extends HTMLElement {
  zoneLabel(index, configured, entity = this.binding?.zones[index]) {
    const registry = this.home?.entities?.[entity];
    const state = this.home?.states?.[entity];
    const names = [configured, this.config.device && this.importedNames?.get(index + 2),
      registry?.name, this.config.device && this.binding?.names?.[index], state?.attributes?.friendly_name];
    return names.find((name) => typeof name === "string" && name.trim())?.trim();
  }

  refreshRadarMap() {
    if (this.zoneEditor) return;
    const device = this.config?.device;
    if (!device || !this.home?.callWS) return;
    const useAlice = this.config.use_alice_map === true;
    const key = JSON.stringify([device, useAlice]);
    const now = Date.now();
    if (this.mapRequestKey === key && (this.mapRequest || now - this.mapLastRead < 60_000)) return;
    if (this.mapRequestKey !== key) {
      this.radarMap = undefined;
      this.importedNames = undefined;
    }
    this.mapRequestKey = key;
    const request = this.home.callWS({
      type: "yndx_presence/alice_map", device_id: device, use_alice: useAlice,
    });
    this.mapRequest = request;
    request.then((map) => {
      if (this.mapRequest !== request) return;
      // A local editor snapshot contains geometry only. Keep display names by endpoint.
      this.importedNames = new Map((map?.zones ?? []).map((zone) => [zone.endpoint, zone.name]));
      if (!this.zoneEditor) this.radarMap = map;
      this.render();
    }).catch(() => undefined).finally(() => {
      if (this.mapRequest !== request) return;
      this.mapRequest = undefined;
      this.mapLastRead = Date.now();
    });
  }

  refreshDeviceBinding() {
    const device = this.config?.device;
    const home = this.home;
    if (!device || !home?.entities || (this.registry === home.entities && this.bindingDevice === device)) return;
    const ids = Object.entries(home.entities).filter(([id, entry]) =>
      entry.device_id === device && entry.platform === "matter" &&
      (isBinarySensor(id) || id.startsWith("sensor.")),
    ).map(([id]) => id).sort();
    this.registry = home.entities;
    const key = JSON.stringify([device, ids.map((id) => [id, home.entities[id].name,
      home.states?.[id]?.attributes?.friendly_name])]);
    if (key === this.bindingKey) return;
    this.bindingKey = key;
    this.bindingDevice = device;
    this.binding = undefined;
    const request = {};
    this.bindingRequest = request;
    if (!ids.length) {
      this.binding = { zones: {} };
      return;
    }
    home.callWS({ type: "config/entity_registry/get_entries", entity_ids: ids })
      .then((entries) => bindMatterEntities(entries, device), () => ({ zones: {} }))
      .then((binding) => {
        if (this.bindingRequest !== request) return;
        this.binding = binding;
        this.render();
      });
  }
}

class YndxPresenceCard extends MatterDeviceElement {
  static getStubConfig(hass) {
    const devices = matterDevices(hass);
    return devices.length === 1 ? { device: devices[0].id } : {};
  }

  static getConfigElement() {
    return create(EDITOR_TAG);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const style = create("style");
    style.textContent = STYLES;
    this.card = create("ha-card");
    this.shadowRoot.append(style, this.card);
  }

  connectedCallback() {
    this.refreshRadarMap();
    this.scheduleTracking();
    this.zoneEditor?.observeSize();
  }

  disconnectedCallback() {
    this.resetTracking();
    this.zoneEditor?.stopObservingSize();
  }

  resetTracking() {
    clearTimeout(this.trackingTimer);
    this.trackingTimer = undefined;
    this.trackingRequest = undefined;
    this.trackedTargets = [];
    this.trackingSample = undefined;
    this.trackingChange = undefined;
    this.trackingError = undefined;
    this.paintTracking();
    this.paintTrackingControls();
  }

  scheduleTracking() {
    const device = this.config?.device;
    if (!device || !this.isConnected || !this.home?.callWS ||
        this.trackingRequest || this.trackingChange || this.trackingTimer !== undefined) return;
    this.trackingTimer = setTimeout(async () => {
      this.trackingTimer = undefined;
      if (document.hidden) {
        this.trackedTargets = [];
        this.paintTracking();
        this.scheduleTracking();
        return;
      }
      this.refreshRadarMap();
      const request = this.home.callWS({ type: "yndx_presence/live_targets", device_id: device });
      this.trackingRequest = request;
      const sample = await request.catch(() => null);
      if (this.trackingRequest !== request) return;
      this.trackingRequest = undefined;
      this.trackingSample = sample;
      this.trackedTargets = sample?.active ? sample.targets : [];
      this.paintTracking();
      this.paintTrackingControls();
      this.scheduleTracking();
    }, 1000);
  }

  paintTracking() {
    if (!this.trackingLayer) return;
    const markers = (this.trackedTargets ?? []).map(({ x, y }) => {
      [x, y] = orientPoint([x, y], this.config?.sensor_wall);
      const marker = create("span", "live-target");
      marker.style.left = `${x}%`;
      marker.style.top = `${y}%`;
      return marker;
    });
    this.trackingLayer.replaceChildren(...markers);
  }

  paintTrackingControls() {
    if (!this.trackingButton || !this.trackingStatus) return;
    const labels = this.trackingLabels;
    const sample = this.trackingSample;
    const managed = Boolean(sample?.managed);
    this.trackingButton.textContent = this.trackingChange ? labels.changing : managed ? labels.stop : labels.start;
    this.trackingButton.setAttribute("aria-pressed", String(managed));
    this.trackingButton.disabled = Boolean(
      this.trackingChange || !sample?.can_control || !sample.available || (sample.active && !managed),
    );
    const left = sample?.seconds_left ?? 0;
    const remaining = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    const count = this.trackedTargets?.length ?? 0;
    const status = managed
      ? left > 0 ? `${labels.live} · ${remaining} · ${labels.targets}: ${count}` : labels.stopping
      : sample?.active ? `${labels.external} · ${labels.targets}: ${count}`
      : sample?.available ? labels.idle : labels.unavailable;
    this.trackingStatus.dataset.error = String(Boolean(this.trackingError));
    if (managed && left > 0 && !this.trackingError) {
      this.trackingStatus.replaceChildren(
        create("span", "wide-status", status),
        create("span", "compact-status", remaining + " · " + labels.shortTargets + ": " + count),
      );
      return;
    }
    this.trackingStatus.textContent = this.trackingError ? `${labels.trackError}: ${this.trackingError}` : status;
  }

  async toggleTracking() {
    if (this.trackingButton?.disabled || this.trackingChange) return;
    const device = this.config.device;
    const enabled = !this.trackingSample?.managed;
    this.trackingRequest = undefined;
    clearTimeout(this.trackingTimer);
    this.trackingTimer = undefined;
    this.trackingError = undefined;
    const request = this.home.callWS({ type: "yndx_presence/set_tracking", device_id: device, enabled });
    this.trackingChange = request;
    this.paintTrackingControls();
    try {
      const status = await request;
      if (this.trackingChange !== request) return;
      this.trackingSample = { ...this.trackingSample, ...status, active: status.managed };
      if (!status.managed) {
        this.trackedTargets = [];
        this.paintTracking();
      }
    } catch (error) {
      if (this.trackingChange === request) this.trackingError = error?.message || String(error);
    } finally {
      if (this.trackingChange === request) {
        this.trackingChange = undefined;
        this.paintTrackingControls();
        this.scheduleTracking();
      }
    }
  }

  setConfig(config) {
    if (config.device && typeof config.device !== "string") throw new Error("Specify a Matter device ID");
    if (config.entity && !isBinarySensor(config.entity)) throw new Error("Specify a room binary_sensor in entity");
    const zones = config.zones ?? [];
    if (!Array.isArray(zones) || zones.length > ZONE_KEYS.length) throw new Error("Specify up to five zones");
    if (config.illuminance && !/^sensor\.[a-z0-9_]+$/.test(config.illuminance)) {
      throw new Error("illuminance must be a sensor entity");
    }
    const normalized = zones.map((zone, index) => ({ ...normalizeZone(zone, index), index }));
    const entities = [config.entity, ...normalized.map(({ entity }) => entity)];
    if (new Set(entities).size !== entities.length) throw new Error("Use a different entity for each zone");
    const layout = ZONE_KEYS.map((key, index) => zoneLayout(config[key], index));
    if (config.device !== this.config?.device) {
      this.zoneEditor?.stopObservingSize();
      this.zoneEditor = undefined;
      this.resetTracking();
    }
    const mode = config.display_mode ?? "auto";
    if (!DISPLAY_MODES.includes(mode)) throw new Error("display_mode must be auto, compact or full");
    this.card.dataset.displayMode = mode;
    this.config = { ...config, sensor_wall: sensorWall(config.sensor_wall), zones: config.device ? layout : normalized };
    this.renderKey = undefined;
    this.refreshDeviceBinding();
    this.refreshRadarMap();
    this.render();
    this.scheduleTracking();
  }

  set hass(hass) {
    this.home = hass;
    this.refreshDeviceBinding();
    this.refreshRadarMap();
    this.render();
    this.scheduleTracking();
  }

  openZones(title, labels, t) {
    this.zoneEditor = new RadarZoneEditor(this, title, labels, t);
    this.zoneEditor.request();
  }

  closeZones() {
    this.zoneEditor?.stopObservingSize();
    this.zoneEditor = undefined;
    this.renderKey = undefined;
    this.mapLastRead = 0;
    this.render();
    this.refreshRadarMap();
    this.card.querySelector(".edit-zones")?.focus({ preventScroll: true });
  }

  getCardSize() {
    return this.config?.device || this.config?.zones.some(({ rect }) => rect) ? 8 : 3;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto" };
  }

  render() {
    if (!this.config || !this.home) return;
    if (this.zoneEditor) return this.zoneEditor.refreshNames();
    const { config, home } = this;
    const locale = home.language?.split(/[-_]/)[0];
    const labels = LABELS[locale] ?? LABELS.en;
    const binding = config.device && this.bindingDevice === config.device ? this.binding : undefined;
    const room = config.device ? binding?.entity : config.entity;
    const illuminance = config.device ? binding?.illuminance : config.illuminance;
    const wall = config.sensor_wall;
    const geometry = config.device ? orientGeometry(this.radarMap, wall) : undefined;
    const importedByEndpoint = new Map((geometry?.zones ?? []).filter(({ endpoint }) => endpoint)
      .map((zone) => [zone.endpoint, zone]));
    const emptyEndpoints = geometry?.empty_endpoints;
    const zones = config.device
      ? config.zones.map((zone) => ({ ...zone, entity: binding?.zones[zone.index] }))
        .filter((zone) => zone.entity && !zone.hidden &&
          (zone.rect || zone.cells?.length ||
            (emptyEndpoints ? !emptyEndpoints.includes(zone.index + 2)
              : !geometry || importedByEndpoint.has(zone.index + 2))))
      : config.zones;
    const displayZones = zones.map(zone => orientZone(zone, wall));
    const names = zones.map((zone) => this.zoneLabel(zone.index, zone.name, zone.entity) ||
      labels.zone + " " + (zone.index + 1));
    const light = home.states[illuminance];
    const lightText = light && !["unknown", "unavailable"].includes(light.state)
      ? home.formatEntityState(light) : "";
    const message = room ? `${labels.room} · ${labels[stateOf(home, room)]}`
      : config.device ? binding ? labels.noSensors : labels.loading : labels.selectDevice;
    const devicePage = config.device || home.entities?.[config.entity]?.device_id;
    const device = home.devices?.[devicePage];
    const area = home.areas?.[device?.area_id]?.name || home.areas?.[home.entities?.[room]?.area_id]?.name;
    const title = config.title?.trim() || area || device?.name_by_user || device?.name || "Yandex Presense Sensor";
    const key = JSON.stringify([locale, title, message, lightText, devicePage, geometry, names,
      ...zones.map(({ entity }) => [entity, stateOf(home, entity)])]);
    if (key === this.renderKey) return;
    this.renderKey = key;

    const header = create("header", "radar-heading");
    const heading = create("div");
    const summary = create("div", "summary");
    if (room) summary.append(create("span", "room-prefix", labels.room + " · "));
    summary.append([room ? labels[stateOf(home, room)] : message, lightText].filter(Boolean).join(" · "));
    heading.append(create("h2", "", title), summary);
    header.append(heading);
    this.trackingButton = undefined;
    this.trackingStatus = undefined;
    const actions = create("div", "header-actions");
    if (devicePage) {
      const link = create("a", "device-link", labels.device);
      link.href = `/config/devices/device/${encodeURIComponent(devicePage)}`;
      link.dataset.deviceLink = "true";
      actions.append(link);
      if (!config.device) header.append(actions);
    }
    const frame = create("div", "map-frame");
    const map = create("div", "map");
    map.setAttribute("role", "group");
    map.setAttribute("aria-label", labels.map);
    const list = create("ul", "zone-list");
    addScale(frame, map, geometry?.scale, wall);
    const plot = create("div", "map-plot");
    plot.append(map);
    frame.append(plot);
    if (geometry?.scale?.radar) {
      const radar = create("span", "radar-marker");
      const [x, y] = geometry.scale.radar;
      radar.style.left = `${x}%`;
      radar.style.top = `${y}%`;
      plot.append(radar);
    }
    addCoverage(map, geometry?.boundary);
    for (const zone of geometry?.zones ?? []) {
      if (isExclusion(zone) && zone.points?.length && zone.enabled) {
        map.append(polygonArea(zone.points, "var(--error-color, #d65b69)"), polygonOutline(zone.points, "exclusion-outline"));
      } else if (!zone.endpoint && zone.points?.length && zone.enabled) {
        const area = polygonArea(zone.points, ZONE_COLORS[0]);
        if (zone.name) area.title = zone.name;
        map.append(area);
      }
      if (!zone.endpoint && zone.enabled && zone.points?.length && zone.name) {
        placeMapLabel(map, create("span", "map-zone-name", zone.name), polygonLabelPosition(zone.points));
      }
    }

    for (const [i, zone] of displayZones.entries()) {
      const imported = importedByEndpoint.get(zone.index + 2);
      const state = imported?.enabled === false ? "unavailable" : stateOf(home, zone.entity);
      const name = names[i];
      const color = zoneColor(zone, zone.index);
      const row = create("li");
      const stateLabel = imported?.enabled === false ? (ZONE_TEXT[locale] ?? ZONE_TEXT.en).disabled : labels[state];
      const status = this.zoneButton("zone", zone.entity, state, name, stateLabel);
      const label = create("span", "zone-label");
      const dot = create("span", "zone-dot");
      dot.style.backgroundColor = color;
      label.append(dot, create("span", "", name));
      status.append(label, create("span", "zone-state", stateLabel));
      row.append(status);
      list.append(row);

      const addName = (position) => {
        const button = this.zoneButton("map-zone-name", zone.entity, state, name, stateLabel);
        button.textContent = name;
        button.title = name;
        placeMapLabel(map, button, position);
      };
      if (imported && isExclusion(imported)) {
        if (imported.enabled && imported.points?.length) addName(polygonLabelPosition(imported.points));
        continue;
      }
      if (imported?.points?.length) {
        map.append(polygonArea(imported.points, color, state));
        if (state === "on") map.append(occupiedOutline([imported.points], zone.index));
        addName(polygonLabelPosition(imported.points));
        continue;
      }
      if (imported?.rects?.length) {
        const parts = [];
        for (const [left, top, right, bottom] of imported.rects) {
          const points = rectPoints(left, top, right, bottom);
          parts.push(points);
          map.append(polygonArea(points, color, state));
        }
        if (state === "on") map.append(occupiedOutline(parts, zone.index));
        addName(rectsLabelPosition(imported.rects));
        continue;
      }
      if (zone.cells?.length) {
        const cells = [...new Set(zone.cells)];
        for (const cell of cells) map.append(createMapCell(cell, zone.index, state, color));
        if (state === "on") {
          const parts = cells.map((cell) => {
            const { x, y } = positionFor(cell);
            return rectPoints(x, y, x + CELL_SIZE, y + CELL_SIZE);
          });
          map.append(occupiedOutline(parts, zone.index));
        }
        addName(cellLabelPosition(cells));
      }
      if (zone.rect) {
        const area = this.zoneButton("area", zone.entity, state, name, labels[state]);
        const { x, y, width, height } = zone.rect;
        if (zone.color) {
          area.style.setProperty("--zone-color", color);
          area.dataset.customColor = "true";
        }
        Object.assign(area.style, { left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` });
        area.append(create("span", "", name));
        map.append(area);
      }
    }

    this.trackingLayer = create("div", "live-targets");
    this.trackingLayer.setAttribute("role", "group");
    this.trackingLayer.setAttribute("aria-label", labels.targets);
    map.append(this.trackingLayer);
    this.paintTracking();
    const focused = this.shadowRoot.activeElement?.dataset;
    this.card.replaceChildren(header);

    if (config.device) {
      this.trackingLabels = labels;
      this.trackingStatus = create("div", "tracking-status");
      this.trackingButton = control(labels.start, () => this.toggleTracking());
      this.trackingButton.dataset.trackingControl = "true";
      this.paintTrackingControls();
      const bar = create("div", "radar-status");
      header.append(this.trackingButton);
      const t = ZONE_TEXT[locale] ?? ZONE_TEXT.en;
      const edit = control(t.edit, () => this.openZones(title, labels, t), "edit-zones");
      edit.dataset.editZones = "true";
      actions.append(edit);
      bar.append(this.trackingStatus, actions);
      this.card.append(bar);
    }
    if (config.device || map.children.length > 1) this.card.append(frame);
    if (list.children.length) this.card.append(list);
    if (focused?.trackingControl) this.trackingButton?.focus({ preventScroll: true });
    else if (focused?.editZones) this.card.querySelector(".edit-zones")?.focus({ preventScroll: true });
    else if (focused?.deviceLink) this.card.querySelector(".device-link")?.focus({ preventScroll: true });
    else if (focused?.entity) {
      Array.from(this.card.querySelectorAll("button")).find(
        (button) => button.dataset.entity === focused.entity && button.dataset.view === focused.view,
      )?.focus({ preventScroll: true });
    }
  }

  zoneButton(view, entity, state, name, label) {
    const button = create("button", view);
    button.type = "button";
    button.dataset.state = state;
    button.dataset.entity = entity;
    button.dataset.view = view;
    button.setAttribute("aria-label", `${name} · ${label}`);
    button.addEventListener("click", () => this.dispatchEvent(new CustomEvent("hass-more-info", {
      detail: { entityId: entity },
      bubbles: true,
      composed: true,
    })));
    return button;
  }
}

const EDITOR_STYLES = `
  :host { display: block; color: var(--primary-text-color); }
  [hidden] { display: none !important; }
  .fields, .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
  label { display: grid; flex: 1 1 140px; gap: 4px; font-size: .9rem; }
  select { min-width: 0; max-width: 100%; }
  label.checkbox { display: flex; flex: 0 0 auto; align-items: center; padding-bottom: 8px; }
  select, input:not([type="checkbox"]), button {
    font: inherit; color: inherit; background: var(--card-background-color);
    border: 1px solid var(--divider-color); border-radius: 6px; padding: 7px;
  }
  input[type="color"] { box-sizing: border-box; width: 100%; min-width: 62px; height: 36px; cursor: pointer; padding: 3px; }
  .zone-color-field { flex: 0 1 88px; }
  button { cursor: pointer; }
  button:disabled { cursor: default; opacity: .5; }
  button[aria-pressed="true"] { border-color: var(--primary-color); }
  .editor-map { margin: 10px 0; touch-action: none; cursor: crosshair; }
  .editor-map:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .cursor { position: absolute; pointer-events: none; box-shadow: inset 0 0 0 2px var(--primary-text-color); }
  .editor-map:not(:focus-visible) .cursor { display: none; }
  .help { margin: 8px 0; color: var(--secondary-text-color); font-size: .85rem; }
`;

function labeledInput(text, input) {
  const label = create("label");
  label.append(create("span", "", text), input);
  return label;
}

class YndxPresenceEditor extends MatterDeviceElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const style = create("style", "", STYLES + EDITOR_STYLES);
    this.selectedZone = 0;
    this.cursor = 0;
    this.device = create("select");
    this.titleField = create("input");
    this.displayMode = create("select");
    this.modeField = labeledInput("Card layout", this.displayMode);
    this.sensorWall = create("select");
    this.wallField = labeledInput("Sensor wall", this.sensorWall);
    this.sensorWall.addEventListener("change", () => this.update({ ...this.config, sensor_wall: this.sensorWall.value }));
    this.setModeLanguage("en");
    this.displayMode.addEventListener("change", () =>
      this.update({ ...this.config, display_mode: this.displayMode.value }));
    this.aliceMap = create("input");
    this.aliceMap.type = "checkbox";
    this.zonePicker = create("select");
    this.zoneName = create("input");
    this.zoneColorPicker = create("input");
    this.zoneColorPicker.type = "color";
    this.zoneColorField = labeledInput("Zone color", this.zoneColorPicker);
    this.zoneColorField.className = "zone-color-field";
    this.resetColorButton = this.button("Default color", () => {
      const key = ZONE_KEYS[this.selectedZone];
      const zone = { ...this.config[key] };
      delete zone.color;
      this.update({ ...this.config, [key]: zone });
    });
    this.zoneHidden = create("input");
    this.zoneHidden.type = "checkbox";
    this.map = create("div", "map editor-map");
    this.map.tabIndex = 0;
    this.map.setAttribute("role", "group");
    this.map.setAttribute("aria-label", "Zone drawing grid");
    this.map.setAttribute("aria-describedby", "drawing-help");
    this.eraseButton = this.button("Erase", () => {
      this.erasing = !this.erasing;
      this.eraseButton.setAttribute("aria-pressed", String(this.erasing));
    });
    this.eraseButton.setAttribute("aria-pressed", "false");
    this.clearButton = this.button("Clear zone", () => {
      const layout = this.cellSets();
      layout[this.selectedZone].clear();
      this.commitCells(layout, new Set([this.selectedZone]));
    });
    this.undoButton = this.button("Undo drawing", () => this.undoDrawing());
    const fields = create("div", "fields");
    fields.append(labeledInput("YNDX-00525 device", this.device), labeledInput("Card title", this.titleField), this.modeField, this.wallField);
    this.aliceOption = labeledInput("Use Home with Alice map", this.aliceMap);
    this.aliceOption.className = "checkbox";
    const zoneFields = create("div", "fields");
    const hidden = labeledInput("Hide zone", this.zoneHidden);
    hidden.className = "checkbox";
    zoneFields.append(labeledInput("Zone", this.zonePicker), labeledInput("Zone name", this.zoneName), this.zoneColorField, this.resetColorButton, hidden);
    const toolbar = create("div", "toolbar");
    toolbar.append(this.eraseButton, this.clearButton, this.undoButton);
    this.drawing = create("section");
    const help = create("p", "help", "Display only. Use Edit zones on the dashboard for real radar changes. Click or drag to paint. Use the arrow keys and Space to paint with a keyboard. Save the card to keep the layout.");
    help.id = "drawing-help";
    this.drawing.append(zoneFields, this.map, toolbar, help);
    this.legacy = create("p", "help", "This card uses entity IDs. Edit its configuration in YAML or add a new card to use the device-based map editor.");
    this.shadowRoot.append(style, fields, this.aliceOption, this.drawing, this.legacy);
    this.device.addEventListener("change", () => {
      this.previousLayout = undefined;
      this.update({ ...this.config, device: this.device.value });
    });
    this.titleField.addEventListener("change", () => this.update({ ...this.config, title: this.titleField.value }));
    this.aliceMap.addEventListener("change", () => this.update({ ...this.config, use_alice_map: this.aliceMap.checked }));
    this.zonePicker.addEventListener("change", () => {
      this.selectedZone = Number(this.zonePicker.value);
      this.refresh();
    });
    this.zoneName.addEventListener("change", () => this.updateZone({ name: this.zoneName.value }));
    this.zoneColorPicker.addEventListener("change", () =>
      this.updateZone({ color: this.zoneColorPicker.value }));
    this.zoneHidden.addEventListener("change", () => this.updateZone({ hidden: this.zoneHidden.checked }));
    this.map.addEventListener("pointerdown", (event) => this.startStroke(event));
    this.map.addEventListener("pointermove", (event) => {
      if (event.pointerId === this.pointer) this.paintTo(this.cellAt(event));
    });
    this.map.addEventListener("pointerup", (event) => {
      if (event.pointerId !== this.pointer) return;
      this.paintTo(this.cellAt(event));
      const { paintLayout, changedZones } = this;
      this.pointer = undefined;
      this.commitCells(paintLayout, changedZones);
    });
    const cancelStroke = (event) => {
      if (event.pointerId !== this.pointer) return;
      this.pointer = undefined;
      this.draw();
    };
    this.map.addEventListener("pointercancel", cancelStroke);
    this.map.addEventListener("lostpointercapture", cancelStroke);
    this.map.addEventListener("keydown", (event) => this.onKey(event));
  }

  setModeLanguage(language) {
    const ru = language?.split(/[-_]/)[0] === "ru";
    if (this.modeRussian === ru) return;
    this.modeRussian = ru;
    this.modeField.firstChild.textContent = ru ? "Вид карточки" : "Card layout";
    this.wallField.firstChild.textContent = ru ? "Стена датчика" : "Sensor wall";
    const walls = ru ? ["Сверху", "Справа", "Снизу", "Слева"] : ["Top", "Right", "Bottom", "Left"];
    this.sensorWall.replaceChildren(...SENSOR_WALLS.map((wall, i) => new Option(walls[i], wall)));
    this.sensorWall.value = this.config?.sensor_wall ?? "top";
    if (this.zoneColorField) {
      this.zoneColorField.firstChild.textContent = ru ? "Цвет зоны" : "Zone color";
      this.resetColorButton.textContent = ru ? "Цвет по умолчанию" : "Default color";
    }
    const names = ru ? ["Автоматически", "Компактный", "Полный"] : ["Automatic", "Compact", "Full"];
    this.displayMode.replaceChildren(...DISPLAY_MODES.map((mode, i) => new Option(names[i], mode)));
    this.displayMode.value = this.config?.display_mode ?? "auto";
  }

  set hass(home) {
    this.setModeLanguage(home.language);
    this.home = home;
    if (this.devices !== home.devices) {
      this.devices = home.devices;
      this.refreshDevices();
    }
    this.refreshSources();
    this.render();
  }

  setConfig(config) {
    this.config = config;
    this.refreshSources();
    this.refreshDevices();
    this.refresh();
  }

  refreshSources() {
    this.refreshDeviceBinding();
    if (this.config?.use_alice_map && this.config.device) this.refreshRadarMap();
    else {
      this.mapRequest = undefined;
      this.mapRequestKey = undefined;
      this.importedNames = undefined;
    }
  }

  render(layout) {
    if (!this.config?.device || this.drawing.hidden) return;
    layout ??= this.cellSets();
    const labels = ZONE_KEYS.map((key, index) => {
      const name = this.zoneLabel(index, this.config[key]?.name) || "Zone " + (index + 1);
      return name + " · " + layout[index].size + " cells";
    });
    if (labels.some((name, i) => this.zonePicker.options[i]?.text !== name)) {
      this.zonePicker.replaceChildren(...labels.map((name, i) => new Option(name, i)));
    }
    this.zonePicker.value = String(this.selectedZone);
  }

  refreshDevices() {
    if (!this.config) return;
    const devices = matterDevices({ devices: this.devices });
    const options = [["", "Select a device"], ...devices.map((device) =>
      [device.id, device.name_by_user || device.name || "YNDX-00525"],
    )];
    if (this.config.device && !options.some(([id]) => id === this.config.device)) {
      options.push([this.config.device, "Configured device (unavailable)"]);
    }
    this.device.replaceChildren(...options.map(([id, name]) => new Option(name, id)));
    this.device.value = this.config.device || "";
  }

  button(text, action) {
    const button = create("button", "", text);
    button.type = "button";
    button.addEventListener("click", action);
    return button;
  }

  refresh() {
    const legacy = Boolean(this.config.entity || this.config.zones);
    this.legacy.hidden = !legacy;
    this.device.disabled = legacy;
    this.drawing.hidden = legacy || !this.config.device;
    this.aliceOption.hidden = this.drawing.hidden;
    this.aliceMap.checked = this.config.use_alice_map === true;
    this.displayMode.value = this.config.display_mode ?? "auto";
    this.sensorWall.value = this.config.sensor_wall ?? "top";
    this.titleField.value = this.config.title || "";
    if (this.drawing.hidden) return;
    const layout = this.cellSets();
    this.render(layout);
    const zone = this.config[ZONE_KEYS[this.selectedZone]];
    this.zoneName.value = zone?.name || "";
    this.zoneColorPicker.value = zoneColor(zone, this.selectedZone);
    this.resetColorButton.disabled = zone?.color === undefined;
    this.zoneHidden.checked = Boolean(zone?.hidden);
    this.clearButton.disabled = !layout[this.selectedZone].size;
    this.undoButton.disabled = !this.previousLayout;
    this.draw(layout);
  }

  draw(layout = this.cellSets()) {
    const nodes = [];
    const wall = this.config.sensor_wall ?? "top";
    for (const [index, cells] of layout.entries()) {
      for (const cell of cells) nodes.push(createMapCell(orientCell(cell, wall), index, index === this.selectedZone ? "selected" : "off",
        zoneColor(this.config[ZONE_KEYS[index]], index)));
    }
    const cursor = createMapCell(orientCell(this.cursor, wall), this.selectedZone, "");
    cursor.className = "cursor";
    this.map.replaceChildren(...nodes, cursor);
  }

  cellSets() {
    return ZONE_KEYS.map((key, index) => layoutCells(zoneLayout(this.config[key], index)));
  }

  cellAt(event) {
    const bounds = this.map.getBoundingClientRect();
    const index = (fraction) => Math.min(GRID_SIZE - 1, Math.max(0, Math.floor(fraction * GRID_SIZE)));
    const visualCell = index((event.clientY - bounds.top) / bounds.height) * GRID_SIZE +
      index((event.clientX - bounds.left) / bounds.width);
    return orientCell(visualCell, inverseWall(this.config.sensor_wall));
  }

  startStroke(event) {
    if (event.button !== 0 || this.pointer !== undefined) return;
    this.pointer = event.pointerId;
    this.map.focus();
    this.map.setPointerCapture(event.pointerId);
    this.prepareStroke(this.cellAt(event));
    this.paintTo(this.cursor);
  }

  prepareStroke(cell) {
    this.cursor = cell;
    this.paintLayout = this.cellSets();
    this.changedZones = new Set();
  }

  paintTo(cell) {
    const x = this.cursor % GRID_SIZE;
    const y = Math.floor(this.cursor / GRID_SIZE);
    const dx = cell % GRID_SIZE - x;
    const dy = Math.floor(cell / GRID_SIZE) - y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    for (let step = 0; step <= steps; step++) {
      const column = Math.round(x + dx * step / steps);
      const row = Math.round(y + dy * step / steps);
      this.paintCell(row * GRID_SIZE + column);
    }
    this.cursor = cell;
    this.draw(this.paintLayout);
  }

  paintCell(cell) {
    for (const [index, cells] of this.paintLayout.entries()) {
      if (!this.erasing && index === this.selectedZone) {
        if (!cells.has(cell)) {
          cells.add(cell);
          this.changedZones.add(index);
        }
      } else if (cells.delete(cell)) this.changedZones.add(index);
    }
  }

  onKey(event) {
    const wall = this.config.sensor_wall;
    const visualCell = orientCell(this.cursor, wall);
    const { x, y } = positionFor(visualCell);
    const move = { ArrowLeft: x > 0 ? -1 : 0, ArrowRight: x < 100 - CELL_SIZE ? 1 : 0,
      ArrowUp: y > 0 ? -GRID_SIZE : 0, ArrowDown: y < 100 - CELL_SIZE ? GRID_SIZE : 0 };
    if (Object.hasOwn(move, event.key)) {
      event.preventDefault();
      this.cursor = orientCell(visualCell + move[event.key], inverseWall(wall));
      this.draw();
    } else if (event.key === " ") {
      event.preventDefault();
      this.prepareStroke(this.cursor);
      this.paintCell(this.cursor);
      this.commitCells(this.paintLayout, this.changedZones);
    }
  }

  commitCells(layout, changed) {
    if (!changed.size) return;
    const config = { ...this.config };
    this.previousLayout = new Map();
    for (const index of changed) {
      const key = ZONE_KEYS[index];
      this.previousLayout.set(key, config[key] ?? {});
      const zone = { ...config[key], cells: Array.from(layout[index]).sort((a, b) => a - b) };
      for (const coordinate of RECT_KEYS) delete zone[coordinate];
      config[key] = zone;
    }
    this.update(config);
  }

  undoDrawing() {
    if (!this.previousLayout) return;
    const config = { ...this.config };
    for (const [key, previous] of this.previousLayout) {
      const zone = { ...config[key] };
      for (const field of [...RECT_KEYS, "cells"]) {
        if (Object.hasOwn(previous, field)) zone[field] = previous[field];
        else delete zone[field];
      }
      config[key] = zone;
    }
    this.previousLayout = undefined;
    this.update(config);
  }

  updateZone(changes) {
    const key = ZONE_KEYS[this.selectedZone];
    this.update({ ...this.config, [key]: { ...this.config[key], ...changes } });
  }

  update(config) {
    this.setConfig(config);
    this.dispatchEvent(new CustomEvent("config-changed", {
      detail: { config },
      bubbles: true,
      composed: true,
    }));
  }
}

if (!customElements.get(EDITOR_TAG)) customElements.define(EDITOR_TAG, YndxPresenceEditor);

if (!customElements.get(TAG)) {
  customElements.define(TAG, YndxPresenceCard);
  (window.customCards ??= []).push({
    type: TAG,
    name: "Yandex Presense Sensor",
    description: "Matter occupancy and a room map for the Yandex presence sensor (model YNDX-00525)",
    documentationURL: "https://github.com/eldarsudden/ha-yndx-presense-sensor#setup",
  });
}

// The management panel reuses the same card and Matter WebSocket API. It does
// not read or modify Lovelace dashboards, and discovers devices from HA.
const PANEL_TAG = "yndx-presence-panel";
const PANEL_TEXT = {
  en: {
    heading: "Presence maps", description: "All YNDX-00525 Matter sensors in one place.",
    all: "All sensors", noArea: "No area", loading: "Loading devices...",
    empty: "No YNDX-00525 Matter sensors found. Pair a sensor in Home Assistant first.",
    count: (n) => `${n} sensor${n === 1 ? "" : "s"}`, mode: "Card layout",
    modes: ["Automatic", "Compact", "Full"], openMenu: "Open menu", filter: "Area",
    restricted: "Administrator access is required.",
  },
  ru: {
    heading: "\u041a\u0430\u0440\u0442\u044b \u043f\u0440\u0438\u0441\u0443\u0442\u0441\u0442\u0432\u0438\u044f",
    description: "\u0412\u0441\u0435 \u0434\u0430\u0442\u0447\u0438\u043a\u0438 Matter YNDX-00525 \u0432 \u043e\u0434\u043d\u043e\u043c \u043c\u0435\u0441\u0442\u0435.",
    all: "\u0412\u0441\u0435 \u0434\u0430\u0442\u0447\u0438\u043a\u0438", noArea: "\u0411\u0435\u0437 \u043a\u043e\u043c\u043d\u0430\u0442\u044b", loading: "\u0417\u0430\u0433\u0440\u0443\u0437\u043a\u0430 \u0443\u0441\u0442\u0440\u043e\u0439\u0441\u0442\u0432...",
    empty: "\u0414\u0430\u0442\u0447\u0438\u043a\u0438 YNDX-00525 \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d\u044b. \u0421\u043d\u0430\u0447\u0430\u043b\u0430 \u0434\u043e\u0431\u0430\u0432\u044c\u0442\u0435 \u0438\u0445 \u0447\u0435\u0440\u0435\u0437 Matter.",
    count: (n) => `\u0414\u0430\u0442\u0447\u0438\u043a\u0438: ${n}`, mode: "\u0412\u0438\u0434 \u043a\u0430\u0440\u0442\u043e\u0447\u043a\u0438",
    modes: ["\u0410\u0432\u0442\u043e\u043c\u0430\u0442\u0438\u0447\u0435\u0441\u043a\u0438", "\u041a\u043e\u043c\u043f\u0430\u043a\u0442\u043d\u044b\u0439", "\u041f\u043e\u043b\u043d\u044b\u0439"],
    openMenu: "\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043c\u0435\u043d\u044e", filter: "\u041a\u043e\u043c\u043d\u0430\u0442\u0430",
    restricted: "\u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044f \u0434\u043e\u0441\u0442\u0443\u043f \u0430\u0434\u043c\u0438\u043d\u0438\u0441\u0442\u0440\u0430\u0442\u043e\u0440\u0430.",
  },
};

function panelRadars(hass, locale = "en") {
  const radars = matterDevices(hass).map((device) => ({
    id: device.id,
    areaId: device.area_id ?? null,
    areaName: hass.areas?.[device.area_id]?.name ?? "",
    deviceName: device.name_by_user || device.name || device.model,
  }));
  const counts = new Map();
  for (const radar of radars) counts.set(radar.areaId, (counts.get(radar.areaId) ?? 0) + 1);
  for (const radar of radars) {
    radar.title = radar.areaName
      ? counts.get(radar.areaId) > 1 ? `${radar.areaName} · ${radar.deviceName}` : radar.areaName
      : radar.deviceName;
  }
  const compare = (a, b) => a.localeCompare(b, locale);
  return radars.sort((a, b) => compare(a.areaName || a.deviceName, b.areaName || b.deviceName) ||
    compare(a.deviceName, b.deviceName) || compare(a.id, b.id));
}

function panelUsableHeight(viewportHeight, hostTop, gridTop) {
  const initialGridTop = gridTop - Math.min(0, hostTop);
  return Math.max(0, Math.floor(viewportHeight - Math.max(0, initialGridTop)));
}

const PANEL_STYLES = `
  :host { display: block; min-height: 100%; color: var(--primary-text-color); background: var(--primary-background-color); }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .app-bar { position: sticky; top: 0; z-index: 4; display: flex; align-items: center; gap: 12px;
    min-height: var(--header-height, 64px); padding: 8px 24px; background: var(--app-header-background-color, var(--card-background-color));
    color: var(--app-header-text-color, var(--primary-text-color)); border-bottom: 1px solid var(--divider-color); }
  .app-bar h1 { margin: 0; font-size: 1.2rem; font-weight: 500; }
  .menu { background: none; border: 0; color: inherit; font: inherit; font-size: 24px; padding: 4px 8px; cursor: pointer; }
  main { padding: 24px; max-width: 1280px; margin: auto; }
  .heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .heading h2 { margin: 0 0 8px; font-size: 1.6rem; font-weight: 600; }
  .heading p { margin: 0; color: var(--secondary-text-color); }
  .count { background: var(--card-background-color); padding: 10px 14px; border: 1px solid var(--divider-color); border-radius: 8px; white-space: nowrap; }
  .controls { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin: 18px 0; }
  .filters { display: flex; flex-wrap: wrap; gap: 6px; flex: 1 1 200px; border-bottom: 1px solid var(--divider-color); }
  .filters button { font: inherit; color: var(--secondary-text-color); border: 0; background: transparent;
    border-bottom: 2px solid transparent; padding: 10px 12px; cursor: pointer; overflow-wrap: anywhere; }
  .filters button[aria-pressed="true"] { border-color: var(--primary-color); color: var(--primary-color); font-weight: 600; }
  .mode { display: flex; align-items: center; gap: 8px; color: var(--secondary-text-color); font-size: .9rem; }
  .mode select { font: inherit; color: var(--primary-text-color); background: var(--card-background-color);
    border: 1px solid var(--divider-color); padding: 8px; border-radius: 6px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
    align-items: start; gap: 16px; }
  .grid > * { min-width: 0; width: 100%; max-width: 550px; }
  /* A square map should use width only while its card also fits vertically. */
  :host([data-panel-mode="compact"]) .grid > * {
    max-width: clamp(280px, calc(var(--panel-usable-height, 100dvh) - 80px), 420px);
  }
  @media (min-width: 601px) and (max-height: 850px) {
    :host([data-panel-mode="compact"]) main { padding-block: 12px; }
    :host([data-panel-mode="compact"]) .heading h2 { margin-bottom: 4px; font-size: 1.4rem; }
    :host([data-panel-mode="compact"]) .count { padding: 6px 12px; }
    :host([data-panel-mode="compact"]) .controls { margin-block: 10px; }
  }
  .empty { color: var(--secondary-text-color); border: 1px dashed var(--divider-color); border-radius: 10px; padding: 24px; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  @media (max-width: 600px) {
    .app-bar { padding-inline: 8px 16px; }
    main { padding: 14px; }
    .heading h2 { font-size: 1.3rem; }
    .filters button { padding: 9px 10px; }
  }
`;

class YndxPresencePanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.cards = new Map();
    this.selectedArea = undefined;
    this.mode = "compact";
    this.fitCards = this.fitCards.bind(this);
    const style = create("style", "", PANEL_STYLES);
    const header = create("header", "app-bar");
    this.menuButton = create("button", "menu", "☰");
    this.menuButton.type = "button";
    this.menuButton.hidden = true;
    this.menuButton.onclick = () => this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }));
    header.append(this.menuButton, create("h1", "", "Yandex Presense Sensor"));
    const main = create("main");
    const heading = create("div", "heading");
    const title = create("div");
    this.headingTitle = create("h2");
    this.description = create("p");
    title.append(this.headingTitle, this.description);
    this.count = create("span", "count");
    heading.append(title, this.count);
    const controls = create("div", "controls");
    this.filters = create("nav", "filters");
    this.modePicker = create("select");
    this.modeLabel = labeledInput("", this.modePicker);
    this.modeLabel.className = "mode";
    this.modePicker.onchange = () => {
      if (!DISPLAY_MODES.includes(this.modePicker.value)) return;
      this.mode = this.modePicker.value;
      this.render();
    };
    controls.append(this.filters, this.modeLabel);
    this.grid = create("div", "grid");
    this.empty = create("p", "empty");
    this.empty.setAttribute("role", "status");
    main.append(heading, controls, this.empty, this.grid);
    this.shadowRoot.append(style, header, main);
  }

  set narrow(value) {
    this.menuButton.hidden = !value;
  }

  set hass(value) {
    this.home = value;
    this.render();
  }

  connectedCallback() {
    this.render();
    // Observe the actual header and filters: their height changes when filters
    // wrap, the locale changes, or the Home Assistant sidebar is opened.
    this.fitObserver = new ResizeObserver(this.fitCards);
    for (const selector of [".app-bar", ".heading", ".controls"]) {
      this.fitObserver.observe(this.shadowRoot.querySelector(selector));
    }
    window.addEventListener("resize", this.fitCards);
    this.fitCards();
  }

  disconnectedCallback() {
    this.fitObserver?.disconnect();
    this.fitObserver = undefined;
    window.removeEventListener("resize", this.fitCards);
  }

  fitCards() {
    if (!this.isConnected) return;
    // Ignore scrolling when deriving the initial first-row position, so the
    // cards do not change size when a user scrolls to additional sensors.
    const hostTop = this.getBoundingClientRect().top;
    const gridTop = this.grid.getBoundingClientRect().top;
    const usable = panelUsableHeight(window.innerHeight, hostTop, gridTop);
    const value = `${usable}px`;
    if (this.grid.style.getPropertyValue("--panel-usable-height") !== value) {
      this.grid.style.setProperty("--panel-usable-height", value);
    }
  }

  render() {
    if (!this.home) return;
    this.dataset.panelMode = this.mode;
    const locale = this.home.language?.split(/[-_]/)[0] === "ru" ? "ru" : "en";
    const t = PANEL_TEXT[locale];
    if (this.locale !== locale) {
      this.locale = locale;
      this.headingTitle.textContent = t.heading;
      this.description.textContent = t.description;
      this.menuButton.setAttribute("aria-label", t.openMenu);
      this.filters.setAttribute("aria-label", t.filter);
      this.modeLabel.firstChild.textContent = t.mode;
      this.modePicker.replaceChildren(...DISPLAY_MODES.map((mode, i) => new Option(t.modes[i], mode)));
      this.modePicker.value = this.mode;
    }

    // Existing server-side entity permission checks still govern all radar reads/writes.
    const allowed = this.home.user?.is_admin === true;
    const radars = allowed ? panelRadars(this.home, locale) : [];
    this.count.textContent = t.count(radars.length);
    const groups = new Map();
    for (const radar of radars) groups.set(radar.areaId, radar.areaName || t.noArea);
    if (this.selectedArea !== undefined && !groups.has(this.selectedArea)) this.selectedArea = undefined;
    const filters = [[undefined, t.all], ...groups.entries()];
    const filterKey = JSON.stringify([locale, filters, this.selectedArea === undefined ? "all" : this.selectedArea]);
    if (this.filterKey !== filterKey) {
      this.filterKey = filterKey;
      this.filters.replaceChildren(...filters.map(([id, label]) => {
        const button = create("button", "", label);
        button.type = "button";
        button.setAttribute("aria-pressed", String(this.selectedArea === id));
        button.onclick = () => { this.selectedArea = id; this.render(); };
        return button;
      }));
    }
    const ids = new Set(radars.map(radar => radar.id));
    for (const [id, card] of this.cards) {
      if (!ids.has(id)) { card.remove(); this.cards.delete(id); }
    }

    const visible = radars.filter(radar => this.selectedArea === undefined || radar.areaId === this.selectedArea);
    const visibleIds = new Set(visible.map(radar => radar.id));
    for (const [id, card] of this.cards) {
      if (!visibleIds.has(id) && card.parentNode === this.grid) card.remove();
    }
    for (const [index, radar] of visible.entries()) {
      let card = this.cards.get(radar.id);
      if (!card) {
        card = create(TAG);
        this.cards.set(radar.id, card);
      }
      const config = { device: radar.id, title: radar.title, display_mode: this.mode };
      const key = JSON.stringify(config);
      if (card.panelConfigKey !== key) {
        card.panelConfigKey = key;
        card.setConfig(config);
      }
      card.hass = this.home;
      // Do not tear down cards on every hass state update: preserve tracking
      // timers and in-progress zone edits, and only reorder when necessary.
      if (this.grid.children[index] !== card) {
        this.grid.insertBefore(card, this.grid.children[index] ?? null);
      }
    }
    this.empty.hidden = visible.length > 0;
    this.empty.textContent = !allowed ? t.restricted : this.home.devices ? t.empty : t.loading;
    this.filters.hidden = !allowed || radars.length === 0;
    this.modeLabel.hidden = !allowed || radars.length === 0;
    this.fitCards();
  }
}

if (!customElements.get(PANEL_TAG)) customElements.define(PANEL_TAG, YndxPresencePanel);
