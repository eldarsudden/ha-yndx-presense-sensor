// Map concept adapted from RAR/ha-aqara-fp400 (MIT, see LICENSE).
const TAG = "yndx-presence-card";
const EDITOR_TAG = "yndx-presence-editor";
const GRID_SIZE = 20;
const CELL_SIZE = 100 / GRID_SIZE;
const RECT_KEYS = ["x", "y", "width", "height"];
const ZONE_KEYS = ["zone_1", "zone_2", "zone_3", "zone_4", "zone_5"];
const ZONE_COLORS = ["#528bff", "#30b981", "#f0ac39", "#ac79eb", "#ec7188"];
const LABELS = {
  en: {
    room: "Whole room", on: "Occupied", off: "Clear",
    unavailable: "Unavailable", zone: "Zone", map: "Room map",
    zones: "Zones", monitoring: "Monitoring",
    exclusion: "Exclusion zones", targets: "Live targets",
    device: "Device", start: "Start tracking", stop: "Stop tracking", live: "Tracking on",
    external: "Tracking started in another app", idle: "Tracking off",
    stopping: "Stopping…", changing: "Updating…", trackError: "Could not change tracking",
    selectDevice: "Select a YNDX-00525 device in the card editor.",
    loading: "Loading Matter sensors…", noSensors: "No room occupancy sensor found for this device.",
  },
  ru: {
    room: "Вся комната", on: "Есть люди", off: "Свободно",
    unavailable: "Нет данных", zone: "Зона", map: "Карта комнаты",
    zones: "Зоны", monitoring: "Поле обзора",
    exclusion: "Зоны исключения", targets: "Цели в реальном времени",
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

function normalizeZone(zone, index) {
  if (!isBinarySensor(zone?.entity)) {
    throw new Error(`zones[${index}].entity must be a binary_sensor`);
  }
  return { entity: zone.entity, name: zone.name, rect: normalizeRect(zone.rect, index) };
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
  const { name, hidden, cells, ...position } = zone ?? {};
  if (cells !== undefined && (!Array.isArray(cells) || cells.some(
    (cell) => !Number.isInteger(cell) || cell < 0 || cell >= GRID_SIZE ** 2,
  ))) throw new Error(`Invalid map cells for zone ${index + 1}`);
  const rect = RECT_KEYS.every((coordinate) => Number.isFinite(position[coordinate]))
    ? Object.fromEntries(RECT_KEYS.map((coordinate) => [coordinate, position[coordinate]]))
    : undefined;
  return { index, name, hidden, cells, rect: cells === undefined ? normalizeRect(rect, index) : undefined };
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

function createMapCell(cell, index, state) {
  const square = create("span", "map-cell");
  const { x, y } = positionFor(cell);
  Object.assign(square.style, { left: `${x}%`, top: `${y}%`, width: `${CELL_SIZE}%`, height: `${CELL_SIZE}%` });
  square.style.setProperty("--zone-color", ZONE_COLORS[index]);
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
  const binding = { zones: {} };
  for (const entry of Object.values(entries ?? {})) {
    if (!entry || entry.device_id !== device || entry.platform !== "matter" || entry.disabled_by) continue;
    const occupancy = entry.unique_id?.match(/-([1-6])-OccupancySensor-1030-0$/);
    if (occupancy && isBinarySensor(entry.entity_id)) {
      const endpoint = Number(occupancy[1]);
      if (endpoint === 1) binding.entity = entry.entity_id;
      else binding.zones[endpoint - 2] = entry.entity_id;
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

function polygonOutline(points, className = "monitoring-outline") {
  const outline = create("span", className);
  for (const [index, [x, y]] of points.entries()) {
    const [nextX, nextY] = points[(index + 1) % points.length];
    const dx = nextX - x;
    const dy = (nextY - y) * 10 / 9;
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

function addScale(frame, map, scale) {
  if (!scale?.depth_m) return;
  const ruler = create("div", "depth-ruler");
  ruler.setAttribute("aria-hidden", "true");
  const step = Math.max(1, Math.ceil(scale.depth_m / 9));
  for (let distance = step; distance <= scale.depth_m; distance += step) {
    const tick = create("span", "", `${distance} m`);
    tick.style.top = `${100 * distance / scale.depth_m}%`;
    ruler.append(tick);
  }
  frame.append(ruler);
  if (scale.cell_x > 0 && scale.cell_y > 0) {
    map.style.setProperty("--radar-grid-size", `${scale.cell_x}% ${scale.cell_y}%`);
  }
}

const STYLES = `
  ha-card { display: block; padding: 18px; }
  header { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; flex-wrap: wrap; }
  h2 { font-size: 1.15rem; line-height: 1.4; margin: 0; }
  .summary { color: var(--secondary-text-color); font-size: .9rem; }
  .source { color: var(--secondary-text-color); border-radius: 999px; padding: 5px 10px;
    background: var(--secondary-background-color); font-size: .78rem; }
  .header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .device-link { color: var(--primary-color); padding: 6px 0; }
  .tracking-control { font: inherit; color: var(--primary-text-color); padding: 6px 10px; cursor: pointer;
    background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 7px; }
  .tracking-control[aria-pressed="true"] { border-color: var(--primary-color); }
  .tracking-control:disabled { opacity: .6; cursor: default; }
  .tracking-status { margin-top: 10px; color: var(--secondary-text-color); font-size: .9rem; }
  .tracking-status[data-error="true"] { color: var(--error-color, #b83f4a); }
  .layer-bar { display: flex; gap: 6px; margin: 14px 0 10px; padding: 4px; border-radius: 10px;
    background: var(--secondary-background-color); }
  .layer-bar button { border: 0; border-radius: 7px; padding: 7px 12px; cursor: pointer; font: inherit;
    color: var(--secondary-text-color); background: transparent; }
  .layer-bar button[aria-pressed="true"] { color: var(--primary-text-color); background: var(--card-background-color); }
  .map-frame { display: flex; margin-top: 12px; }
  .map-frame .map { flex: 1; min-width: 0; margin-top: 0; aspect-ratio: 9 / 10; }
  .map-frame .map.has-coverage { background: none; }
  .depth-ruler { width: 40px; position: relative; flex: 0 0 40px;
    color: var(--secondary-text-color); font-size: .78rem; }
  .depth-ruler span { position: absolute; right: 7px; transform: translateY(-55%); white-space: nowrap; }
  .map {
    position: relative; aspect-ratio: 4 / 3; margin-top: 16px; overflow: hidden;
    background-color: var(--secondary-background-color, #eee);
    background-image:
      linear-gradient(to right, var(--divider-color) 1px, transparent 1px),
      linear-gradient(to bottom, var(--divider-color) 1px, transparent 1px);
    background-size: ${CELL_SIZE}% ${CELL_SIZE}%; border: 1px solid var(--divider-color); border-radius: 12px;
  }
  .map-cell { position: absolute; pointer-events: none; background: var(--zone-color); opacity: .38; }
  .map-cell[data-state="on"], .map-cell[data-state="selected"] { opacity: .85; }
  .map-cell[data-state="unavailable"] { opacity: .16; }
  .imported-shape { position: absolute; inset: 0; pointer-events: none; background: var(--zone-color); opacity: .38; }
  .imported-shape[data-state="on"] { opacity: .85; }
  .imported-shape[data-state="unavailable"] { opacity: .2; }
  .map-boundary {
    position: absolute; inset: 0; pointer-events: none;
    background-color: var(--secondary-background-color, #eee);
    background-image:
      linear-gradient(to right, var(--divider-color) 1px, transparent 1px),
      linear-gradient(to bottom, var(--divider-color) 1px, transparent 1px);
    background-size: var(--radar-grid-size, ${CELL_SIZE}% ${CELL_SIZE}%);
  }
  .monitoring-outline, .exclusion-outline { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
  .monitoring-edge { position: absolute; height: 0; transform-origin: left center;
    border-top: 2px dashed var(--warning-color, #eab537); }
  .exclusion-outline .monitoring-edge { border-top: 2px solid var(--error-color, #d65b69); }
  .radar-marker { position: absolute; z-index: 2; width: 13px; height: 13px; pointer-events: none;
    transform: translate(-50%, -10%); border-radius: 50%; background: var(--secondary-text-color);
    box-shadow: 0 0 0 4px var(--card-background-color); }
  .live-targets { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
  .live-target { position: absolute; width: 14px; height: 14px; border-radius: 50%;
    transform: translate(-50%, -50%); background: var(--primary-color, #8159ff);
    box-shadow: 0 0 0 4px var(--card-background-color); }
  .area {
    position: absolute; box-sizing: border-box; padding: 4px; overflow: hidden;
    display: grid; place-items: center; border: 2px solid var(--secondary-text-color);
    border-radius: 5px; background: var(--card-background-color);
    color: var(--primary-text-color); font: inherit; cursor: pointer;
  }
  .area[data-state="on"] {
    border-color: var(--success-color, #22804a);
    box-shadow: inset 0 0 0 2px var(--success-color, #22804a);
    background: color-mix(in srgb, var(--success-color, #22804a) 22%, var(--card-background-color));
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
  .zone-label { display: inline-flex; gap: 8px; align-items: baseline; }
  .zone-dot { display: inline-block; flex: 0 0 9px; width: 9px; height: 9px; border-radius: 50%; }
  [data-state="on"] > .zone-state { color: var(--success-color, #22804a); font-weight: 600; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
`;

class YndxPresenceCard extends HTMLElement {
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
  }

  disconnectedCallback() {
    this.resetTracking();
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
    if (config.device !== this.config?.device) this.resetTracking();
    this.config = { ...config, zones: config.device ? layout : normalized };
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

  refreshRadarMap() {
    const device = this.config?.device;
    if (!device || !this.home?.callWS) return;
    const useAlice = this.config.use_alice_map === true;
    const key = JSON.stringify([device, useAlice]);
    const now = Date.now();
    if (this.mapRequestKey === key && (this.mapRequest || now - this.mapLastRead < 60_000)) return;
    if (this.mapRequestKey !== key) {
      this.radarMap = undefined;
      this.layer = undefined;
    }
    this.mapRequestKey = key;
    const request = this.home.callWS({
      type: "yndx_presence/alice_map", device_id: device, use_alice: useAlice,
    });
    this.mapRequest = request;
    request.then((map) => {
      if (this.mapRequest !== request) return;
      this.radarMap = map;
      if (this.layer === "exclusions" && !map?.zones.some(isExclusion)) this.layer = undefined;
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
    const key = JSON.stringify([device, ids]);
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

  getCardSize() {
    return this.config?.device || this.config?.zones.some(({ rect }) => rect) ? 8 : 3;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto" };
  }

  render() {
    if (!this.config || !this.home) return;
    const { config, home } = this;
    const locale = home.language?.split(/[-_]/)[0];
    const labels = LABELS[locale] ?? LABELS.en;
    const binding = config.device && this.bindingDevice === config.device ? this.binding : undefined;
    const room = config.device ? binding?.entity : config.entity;
    const illuminance = config.device ? binding?.illuminance : config.illuminance;
    const geometry = config.device ? this.radarMap : undefined;
    const importedByEndpoint = new Map((geometry?.zones ?? []).filter(({ endpoint }) => endpoint)
      .map((zone) => [zone.endpoint, zone]));
    const emptyEndpoints = geometry?.empty_endpoints;
    const zones = config.device
      ? config.zones.map((zone) => ({ ...zone, entity: binding?.zones[zone.index] }))
        .filter((zone) => zone.entity && !zone.hidden &&
          (zone.name || zone.rect || zone.cells?.length ||
            (emptyEndpoints ? !emptyEndpoints.includes(zone.index + 2)
              : !geometry || importedByEndpoint.has(zone.index + 2))))
      : config.zones;
    const light = home.states[illuminance];
    const lightText = light && !["unknown", "unavailable"].includes(light.state)
      ? home.formatEntityState(light) : "";
    const message = room ? `${labels.room} · ${labels[stateOf(home, room)]}`
      : config.device ? binding ? labels.noSensors : labels.loading : labels.selectDevice;
    const title = config.title || home.devices?.[config.device]?.name_by_user ||
      home.devices?.[config.device]?.name || "YNDX-00525";
    const devicePage = config.device || home.entities?.[config.entity]?.device_id;
    const showZones = this.layer !== "monitoring" || !geometry?.boundary?.length;
    const showExclusions = this.layer === "exclusions";
    const key = JSON.stringify([locale, title, message, lightText, devicePage, showZones, showExclusions, geometry, ...zones.map(({ entity }) => [entity, stateOf(home, entity)])]);
    if (key === this.renderKey) return;
    this.renderKey = key;

    const header = create("header");
    const heading = create("div");
    heading.append(
      create("h2", "", title),
      create("div", "summary", [message, lightText].filter(Boolean).join(" · ")),
    );
    header.append(heading);
    this.trackingButton = undefined;
    this.trackingStatus = undefined;
    if (devicePage) {
      const actions = create("div", "header-actions");
      const link = create("a", "device-link", labels.device);
      link.href = `/config/devices/device/${encodeURIComponent(devicePage)}`;
      link.dataset.deviceLink = "true";
      actions.append(link);
      if (config.device) {
        this.trackingLabels = labels;
        this.trackingButton = create("button", "tracking-control");
        this.trackingButton.type = "button";
        this.trackingButton.dataset.trackingControl = "true";
        this.trackingButton.addEventListener("click", () => this.toggleTracking());
        this.trackingStatus = create("div", "tracking-status");
        actions.append(this.trackingButton);
        this.paintTrackingControls();
      }
      header.append(actions);
    }
    const frame = create("div", "map-frame");
    const map = create("div", geometry?.boundary?.length ? "map has-coverage" : "map");
    map.setAttribute("role", "group");
    map.setAttribute("aria-label", labels.map);
    const list = create("ul");
    addScale(frame, map, geometry?.scale);
    frame.append(map);
    if (geometry?.scale?.radar) {
      const radar = create("span", "radar-marker");
      const [x, y] = geometry.scale.radar;
      radar.style.left = `${x}%`;
      radar.style.top = `${y}%`;
      map.append(radar);
    }
    if (geometry?.boundary?.length) {
      map.append(polygonArea(geometry.boundary, undefined, undefined, "map-boundary"));
      if (!showZones) map.append(polygonOutline(geometry.boundary));
    }
    for (const zone of geometry?.zones ?? []) {
      if (isExclusion(zone) && showZones && zone.points?.length && zone.enabled) {
        map.append(polygonArea(zone.points, "var(--error-color, #d65b69)"), polygonOutline(zone.points, "exclusion-outline"));
      } else if (showZones && !showExclusions && !zone.endpoint && zone.points?.length && zone.enabled) {
        const area = polygonArea(zone.points, ZONE_COLORS[0]);
        if (zone.name) area.title = zone.name;
        map.append(area);
      }
    }

    for (const zone of zones) {
      const imported = importedByEndpoint.get(zone.index + 2);
      const state = imported?.enabled === false ? "unavailable" : stateOf(home, zone.entity);
      const name = imported?.name || zone.name || `${labels.zone} ${zone.index + 1}`;
      const row = create("li");
      const status = this.zoneButton("zone", zone.entity, state, name, labels[state]);
      const label = create("span", "zone-label");
      const dot = create("span", "zone-dot");
      dot.style.backgroundColor = ZONE_COLORS[zone.index];
      label.append(dot, create("span", "", name));
      status.append(label, create("span", "zone-state", labels[state]));
      row.append(status);
      list.append(row);

      if (!showZones || showExclusions || (imported && isExclusion(imported))) continue;
      if (imported?.points?.length) {
        map.append(polygonArea(imported.points, ZONE_COLORS[zone.index], state));
        continue;
      }
      if (imported?.rects?.length) {
        for (const [left, top, right, bottom] of imported.rects) {
          const points = [[left, top], [right, top], [right, bottom], [left, bottom]];
          map.append(polygonArea(points, ZONE_COLORS[zone.index], state));
        }
        continue;
      }
      for (const cell of new Set(zone.cells)) map.append(createMapCell(cell, zone.index, state));
      if (zone.rect) {
        const area = this.zoneButton("area", zone.entity, state, name, labels[state]);
        const { x, y, width, height } = zone.rect;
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
    if (this.trackingStatus) this.card.append(this.trackingStatus);
    if (geometry?.boundary?.length) {
      const layers = create("div", "layer-bar");
      const button = (layer, text, active) => {
        const node = create("button", "", text);
        node.type = "button";
        node.dataset.layer = layer;
        node.setAttribute("aria-pressed", String(active));
        node.addEventListener("click", () => {
          this.layer = layer;
          this.render();
        });
        return node;
      };
      layers.append(button("zones", labels.zones, showZones && !showExclusions));
      if (geometry.zones.some((zone) => isExclusion(zone) && zone.points?.length)) {
        layers.append(button("exclusions", labels.exclusion, showExclusions));
      }
      layers.append(button("monitoring", labels.monitoring, !showZones));
      this.card.append(layers);
    }
    if (config.device || map.children.length > 1) this.card.append(frame);
    if (list.children.length) this.card.append(list);
    if (focused?.trackingControl) this.trackingButton?.focus({ preventScroll: true });
    else if (focused?.deviceLink) this.card.querySelector(".device-link")?.focus({ preventScroll: true });
    else if (focused?.entity || focused?.layer) {
      Array.from(this.card.querySelectorAll("button")).find(
        (button) => focused.layer ? button.dataset.layer === focused.layer
          : button.dataset.entity === focused.entity && button.dataset.view === focused.view,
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
  label.checkbox { display: flex; flex: 0 0 auto; align-items: center; padding-bottom: 8px; }
  select, input:not([type="checkbox"]), button {
    font: inherit; color: inherit; background: var(--card-background-color);
    border: 1px solid var(--divider-color); border-radius: 6px; padding: 7px;
  }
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

class YndxPresenceEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const style = create("style", "", STYLES + EDITOR_STYLES);
    this.selectedZone = 0;
    this.cursor = 0;
    this.device = create("select");
    this.titleField = create("input");
    this.aliceMap = create("input");
    this.aliceMap.type = "checkbox";
    this.zonePicker = create("select");
    this.zoneName = create("input");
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
    fields.append(labeledInput("YNDX-00525 device", this.device), labeledInput("Card title", this.titleField));
    this.aliceOption = labeledInput("Use Home with Alice map", this.aliceMap);
    this.aliceOption.className = "checkbox";
    const zoneFields = create("div", "fields");
    const hidden = labeledInput("Hide zone", this.zoneHidden);
    hidden.className = "checkbox";
    zoneFields.append(labeledInput("Zone", this.zonePicker), labeledInput("Zone name", this.zoneName), hidden);
    const toolbar = create("div", "toolbar");
    toolbar.append(this.eraseButton, this.clearButton, this.undoButton);
    this.drawing = create("section");
    const help = create("p", "help", "Select a zone, then click or drag to paint. Use the arrow keys and Space to paint with a keyboard. Save the card to keep the layout.");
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

  set hass(home) {
    if (this.devices === home.devices) return;
    this.devices = home.devices;
    this.refreshDevices();
  }

  setConfig(config) {
    this.config = config;
    this.refreshDevices();
    this.refresh();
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
    this.titleField.value = this.config.title || "";
    if (this.drawing.hidden) return;
    const layout = this.cellSets();
    this.zonePicker.replaceChildren(...ZONE_KEYS.map((key, index) => {
      const name = this.config[key]?.name || `Zone ${index + 1}`;
      return new Option(`${name} · ${layout[index].size} cells`, index);
    }));
    this.zonePicker.value = String(this.selectedZone);
    const zone = this.config[ZONE_KEYS[this.selectedZone]];
    this.zoneName.value = zone?.name || "";
    this.zoneHidden.checked = Boolean(zone?.hidden);
    this.clearButton.disabled = !layout[this.selectedZone].size;
    this.undoButton.disabled = !this.previousLayout;
    this.draw(layout);
  }

  draw(layout = this.cellSets()) {
    const nodes = [];
    for (const [index, cells] of layout.entries()) {
      for (const cell of cells) nodes.push(createMapCell(cell, index, index === this.selectedZone ? "selected" : "off"));
    }
    const cursor = createMapCell(this.cursor, this.selectedZone, "");
    cursor.className = "cursor";
    this.map.replaceChildren(...nodes, cursor);
  }

  cellSets() {
    return ZONE_KEYS.map((key, index) => layoutCells(zoneLayout(this.config[key], index)));
  }

  cellAt(event) {
    const bounds = this.map.getBoundingClientRect();
    const index = (fraction) => Math.min(GRID_SIZE - 1, Math.max(0, Math.floor(fraction * GRID_SIZE)));
    return index((event.clientY - bounds.top) / bounds.height) * GRID_SIZE +
      index((event.clientX - bounds.left) / bounds.width);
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
    const { x, y } = positionFor(this.cursor);
    const move = { ArrowLeft: x > 0 ? -1 : 0, ArrowRight: x < 100 - CELL_SIZE ? 1 : 0,
      ArrowUp: y > 0 ? -GRID_SIZE : 0, ArrowDown: y < 100 - CELL_SIZE ? GRID_SIZE : 0 };
    if (Object.hasOwn(move, event.key)) {
      event.preventDefault();
      this.cursor += move[event.key];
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
    name: "Yandex YNDX-00525 Presence",
    description: "Matter occupancy and a room map for the Yandex radar",
    documentationURL: "https://github.com/eldarsudden/ha-yndx-presense-sensor#setup",
  });
}
