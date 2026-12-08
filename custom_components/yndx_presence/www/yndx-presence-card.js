// Map concept adapted from RAR/ha-aqara-fp400 (MIT, see LICENSE).
const TAG = "yndx-presence-card";
const RECT_KEYS = ["x", "y", "width", "height"];
const ZONE_KEYS = ["zone_1", "zone_2", "zone_3", "zone_4", "zone_5"];
const FORM_LABELS = {
  title: "Card title",
  device: "YNDX-00525 device",
  name: "Zone name",
  hidden: "Hide this zone",
  x: "Left (%)",
  y: "Top (%)",
  width: "Width (%)",
  height: "Height (%)",
};
const LABELS = {
  en: {
    room: "Whole room", on: "Occupied", off: "Clear",
    unavailable: "Unavailable", zone: "Zone", map: "Room map",
    selectDevice: "Select a YNDX-00525 device in the card editor.",
    loading: "Loading Matter sensors…", noSensors: "No room occupancy sensor found for this device.",
  },
  ru: {
    room: "Вся комната", on: "Есть люди", off: "Свободно",
    unavailable: "Нет данных", zone: "Зона", map: "Карта комнаты",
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
  const { name, hidden, ...position } = zone ?? {};
  const rect = RECT_KEYS.every((coordinate) => Number.isFinite(position[coordinate]))
    ? Object.fromEntries(RECT_KEYS.map((coordinate) => [coordinate, position[coordinate]]))
    : undefined;
  return { index, name, hidden, rect: normalizeRect(rect, index) };
}

function zoneForm(name, index) {
  return {
    type: "expandable",
    name,
    title: `Zone ${index + 1}`,
    schema: [
      { name: "name", selector: { text: {} } },
      { name: "hidden", selector: { boolean: {} } },
      {
        type: "grid",
        name: "",
        schema: RECT_KEYS.map((coordinate) => ({
          name: coordinate,
          selector: { number: { min: coordinate === "x" || coordinate === "y" ? 0 : 1, max: 100, mode: "box" } },
        })),
      },
    ],
  };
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

const STYLES = `
  ha-card { display: block; padding: 18px; }
  header { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; flex-wrap: wrap; }
  h2 { font-size: 1.15rem; line-height: 1.4; margin: 0; }
  .summary { color: var(--secondary-text-color); font-size: .9rem; }
  .map {
    position: relative; aspect-ratio: 4 / 3; margin-top: 16px; overflow: hidden;
    background-color: var(--secondary-background-color, #eee);
    background-image:
      linear-gradient(to right, var(--divider-color) 1px, transparent 1px),
      linear-gradient(to bottom, var(--divider-color) 1px, transparent 1px);
    background-size: 10% 10%; border: 1px solid var(--divider-color); border-radius: 12px;
  }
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
  [data-state="on"] > .zone-state { color: var(--success-color, #22804a); font-weight: 600; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
`;

class YndxPresenceCard extends HTMLElement {
  static getStubConfig(hass) {
    const devices = Object.values(hass?.devices ?? {}).filter(
      (device) => device.model === "YNDX-00525" && !device.disabled_by &&
        device.identifiers?.some(([domain]) => domain === "matter"),
    );
    return devices.length === 1 ? { device: devices[0].id } : {};
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "title", selector: { text: {} } },
        { name: "device", required: true, selector: { device: { filter: { integration: "matter", model: "YNDX-00525" } } } },
        ...ZONE_KEYS.map(zoneForm),
      ],
      computeLabel: ({ name }) => FORM_LABELS[name],
      computeHelper: ({ name }) => name === "x" ? "Fill all four coordinates to show the zone on the map." : undefined,
      assertConfig: (config) => {
        if (config.entity || config.zones != null) {
          throw new Error("Edit the existing entity-based card in YAML, or add a new card using the device picker.");
        }
      },
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const style = create("style");
    style.textContent = STYLES;
    this.card = create("ha-card");
    this.shadowRoot.append(style, this.card);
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
    this.config = { ...config, zones: config.device ? layout : normalized };
    this.renderKey = undefined;
    this.refreshDeviceBinding();
    this.render();
  }

  set hass(hass) {
    this.home = hass;
    this.refreshDeviceBinding();
    this.render();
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
    return this.config?.zones.some(({ rect }) => rect) ? 8 : 3;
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
    const zones = config.device
      ? config.zones.map((zone) => ({ ...zone, entity: binding?.zones[zone.index] }))
        .filter((zone) => zone.entity && !zone.hidden)
      : config.zones;
    const light = home.states[illuminance];
    const lightText = light && !["unknown", "unavailable"].includes(light.state)
      ? home.formatEntityState(light) : "";
    const message = room ? `${labels.room} · ${labels[stateOf(home, room)]}`
      : config.device ? binding ? labels.noSensors : labels.loading : labels.selectDevice;
    const title = config.title || home.devices?.[config.device]?.name_by_user ||
      home.devices?.[config.device]?.name || "YNDX-00525";
    const key = JSON.stringify([locale, title, message, lightText, ...zones.map(({ entity }) => [entity, stateOf(home, entity)])]);
    if (key === this.renderKey) return;
    this.renderKey = key;

    const header = create("header");
    header.append(
      create("h2", "", title),
      create("div", "summary", [message, lightText].filter(Boolean).join(" · ")),
    );
    const map = create("div", "map");
    map.setAttribute("role", "group");
    map.setAttribute("aria-label", labels.map);
    const list = create("ul");

    for (const zone of zones) {
      const state = stateOf(home, zone.entity);
      const name = zone.name || `${labels.zone} ${zone.index + 1}`;
      const row = create("li");
      const status = this.zoneButton("zone", zone.entity, state, name, labels[state]);
      status.append(create("span", "", name), create("span", "zone-state", labels[state]));
      row.append(status);
      list.append(row);

      if (zone.rect) {
        const area = this.zoneButton("area", zone.entity, state, name, labels[state]);
        const { x, y, width, height } = zone.rect;
        Object.assign(area.style, { left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` });
        area.append(create("span", "", name));
        map.append(area);
      }
    }

    const focused = this.shadowRoot.activeElement?.dataset;
    this.card.replaceChildren(header);
    if (map.children.length) this.card.append(map);
    if (list.children.length) this.card.append(list);
    if (focused?.entity) {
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

if (!customElements.get(TAG)) {
  customElements.define(TAG, YndxPresenceCard);
  (window.customCards ??= []).push({
    type: TAG,
    name: "Yandex YNDX-00525 Presence",
    description: "Matter occupancy and a room map for the Yandex radar",
    documentationURL: "https://github.com/eldarsudden/ha-yndx-presense-sensor#setup",
  });
}
