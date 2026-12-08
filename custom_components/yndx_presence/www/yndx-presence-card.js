// Map concept adapted from RAR/ha-aqara-fp400 (MIT, see LICENSE).
const TAG = "yndx-presence-card";
const RECT_KEYS = ["x", "y", "width", "height"];
const LABELS = {
  en: {
    room: "Whole room", on: "Occupied", off: "Clear",
    unavailable: "Unavailable", zone: "Zone", map: "Room map",
  },
  ru: {
    room: "Вся комната", on: "Есть люди", off: "Свободно",
    unavailable: "Нет данных", zone: "Зона", map: "Карта комнаты",
  },
};

function isBinarySensor(entity) {
  return typeof entity === "string" && /^binary_sensor\.[a-z0-9_]+$/.test(entity);
}

function normalizeZone(zone, index) {
  if (!isBinarySensor(zone?.entity)) {
    throw new Error(`zones[${index}].entity must be a binary_sensor`);
  }
  if (zone.rect === undefined) return { entity: zone.entity, name: zone.name };
  const { rect } = zone;
  if (
    !rect || RECT_KEYS.some((key) => !Number.isFinite(rect[key])) ||
    rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
    rect.x + rect.width > 100 || rect.y + rect.height > 100
  ) {
    throw new Error(`zones[${index}].rect must fit inside the map (0–100%)`);
  }
  return { entity: zone.entity, name: zone.name, rect: { ...rect } };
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
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const style = create("style");
    style.textContent = STYLES;
    this.card = create("ha-card");
    this.shadowRoot.append(style, this.card);
  }

  setConfig(config) {
    if (!isBinarySensor(config?.entity)) throw new Error("Specify a room binary_sensor in entity");
    const zones = config.zones ?? [];
    if (!Array.isArray(zones) || zones.length > 5) throw new Error("Specify up to five zones");
    if (config.illuminance && !/^sensor\.[a-z0-9_]+$/.test(config.illuminance)) {
      throw new Error("illuminance must be a sensor entity");
    }
    this.config = { ...config, zones: zones.map(normalizeZone) };
    const entities = [config.entity, ...this.config.zones.map(({ entity }) => entity)];
    if (new Set(entities).size !== entities.length) throw new Error("Use a different entity for each zone");
    this.entityIds = config.illuminance ? [...entities, config.illuminance] : entities;
    this.renderKey = undefined;
    this.render();
  }

  set hass(hass) {
    this.home = hass;
    this.render();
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
    const light = home.states[config.illuminance];
    const lightText = light && !["unknown", "unavailable"].includes(light.state)
      ? home.formatEntityState(light) : "";
    const key = JSON.stringify([locale, lightText, ...this.entityIds.map((id) => home.states[id]?.state)]);
    if (key === this.renderKey) return;
    this.renderKey = key;

    const header = create("header");
    const roomState = labels[stateOf(home, config.entity)];
    header.append(
      create("h2", "", config.title || "YNDX-00525"),
      create("div", "summary", [`${labels.room} · ${roomState}`, lightText].filter(Boolean).join(" · ")),
    );
    const map = create("div", "map");
    map.setAttribute("role", "group");
    map.setAttribute("aria-label", labels.map);
    const list = create("ul");

    for (const [index, zone] of config.zones.entries()) {
      const state = stateOf(home, zone.entity);
      const name = zone.name || `${labels.zone} ${index + 1}`;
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
  });
}
