# Yandex Presense Sensor for Home Assistant

A presence map for the Yandex radar presence sensor (model YNDX-00525), inspired by [ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400). The dashboard card highlights occupied zones using the sensor's existing Matter entities. The integration also adds an action that reads vendor-specific attributes through the existing Matter controller.

Once the sensor is paired with Home Assistant, the card reads its map and occupancy locally over Matter. Home with Alice can still configure zones on the same radar. Enable **Use Home with Alice map** in the card editor to display the matching map, names, and zone types from the optional [Yandex Station integration](https://github.com/AlexxIT/YandexStation).

## Requirements

Home Assistant 2026.12 or later with the Matter integration running and the YNDX-00525 already paired over Matter.

<!-- ha-marketplace:exclude-start -->

## Installation

[![Open Yandex Presense Sensor in Home Assistant Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=eldarsudden&repository=ha-yndx-presense-sensor&category=integration)

Open the repository in Marketplace, add it as a custom integration if prompted, and select **Install**. You can also use **Settings → Marketplace → Add from link** with this repository's URL. For a manual installation, copy `custom_components/yndx_presence` to the `custom_components` directory in your Home Assistant configuration.

<!-- ha-marketplace:exclude-end -->

## Setup

Restart Home Assistant after installation. Go to **Settings → Devices & services → Add integration** and select **Yandex Presense Sensor**.

<!-- ha-marketplace:exclude-start -->

[![Set up Yandex Presense Sensor after installation](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=yndx_presence)

<!-- ha-marketplace:exclude-end -->

The integration registers the card resource automatically. Reload the dashboard if it was open during setup. Edit your dashboard, select **Add card**, and choose **Yandex Presense Sensor**.

If there is one YNDX-00525 on Matter, the card selects it automatically. If there are several, select a device for each card. The card finds the selected device's room occupancy, zone occupancy, and illuminance entities, including renamed entities.

Select **Device** in the card header to open that radar's device page in Home Assistant.

The header uses the custom card title, then the Home Assistant area, then the device name. The compact map shows the coverage outline and detection zones together.

## Radar management panel

After installing or updating the integration, restart Home Assistant. Administrators will see **Yandex Presense Sensor** in the sidebar (also available at `/yndx-presence-sensor`). No dashboard configuration is required. All enabled Matter devices with model **YNDX-00525** are discovered automatically. The device's assigned Home Assistant Area is used as its title and as an area filter; if no Area is assigned, its device name is shown. Multiple sensors in the same Area stay separate and include their device names.

The panel reuses the dashboard card's live occupancy, illuminance, radar maps, tracking controls and physical zone editor. Choose Compact, Full or Automatic layout; Compact is the default. Compact cards are capped at 420 px wide and the panel also adapts their width to the available viewport height, preserving square maps without scaling text or controls. The Compact zone editor also adapts its square drawing grid to the available height, with a minimum size for precise editing. The panel uses the automatic device-based card configuration and standard palette rather than reading or changing existing dashboard-specific colors, names or layout overrides. Existing Lovelace cards and local Matter pairing are unchanged.

## Edit zones on the radar

Use a device-based card and the [Matter Server model with zone commands](tools/matter-server/README.md). The original tracking-only model needs updating. The editor uses Home Assistant's existing Matter connection and needs control permission for the radar. Tested protocol on YNDX-00525 build 83 and matter.js Server 1.6.1.

1. Select **Edit zones** next to **Device** in the tracking status row. The editor reads the native 16 × 16 grid directly over Matter. Slots 1–5 correspond to endpoints 2–6.
2. Select an empty slot to create a zone or choose a saved zone. Drag from an empty cell to draw or from a selected cell to erase. Keyboard users can move with the arrow keys and toggle with Space or Enter.
3. **Undo**, **Clear** and **Reset** only affect the draft. Choose **Create zone** or **Save to radar** to write it. Save or reset before switching slots or finishing.
4. **Disable** and **Enable** apply immediately. **Delete** asks for confirmation. These operations affect the physical radar and may affect automations.

The editor reads the map again before writing and checks the result on the radar. If the map changed elsewhere or a write cannot be confirmed, refresh and check the slot before trying again. Only single mutable grid zones are editable. The main coverage boundary, polygon zones and exclusion zones are protected. Names and hidden flags stay in card settings. Editing uses the local map even when the optional Alice display is selected.

## Map display

Choose **Card layout** in the visual editor. **Automatic** follows the card width. **Compact** and **Full** apply the chosen layout at any width. In YAML, set `display_mode` to `auto`, `compact` or `full`. Existing cards default to `auto`. In compact layout, zone names appear directly on the map and the list below it is hidden. Occupied zones have a dark green label and a light green outline. For each zone, open the card editor, select the zone and choose **Zone color**. **Default color** restores its original palette color. The color is saved in the card configuration and is used in Compact, Full, and Automatic layouts, including the zone legend and physical zone editor preview. It does not change radar settings or the green occupied-state indicator.

Choose **Sensor wall** (Top, Right, Bottom or Left) in the visual card editor, or set `sensor_wall: right` (one of `top`, `right`, `bottom`, `left`) in YAML. This rotates the map, field of view, zones, depth ruler and live targets together while keeping labels upright. The dashboard and device-zone drawing grids follow the same orientation; stored coordinates and Matter commands remain in the native sensor frame. The setting is saved per card and never changes the sensor itself. Existing cards and the separate sidebar panel default to Top.

Each card reads the selected radar's field of view, grid, origin, range, and available zone geometry. The default Matter mode displays both polygon boundaries and painted detection zones reported as cell maps. The zone list and both editors use the name set in the card, then the name from the optional Alice map, then the Home Assistant entity name. Unnamed zones keep their slot numbers. The map refreshes automatically so zone changes made in Home with Alice can appear in Home Assistant. Matter Server must support reading the sensor's vendor-specific structures to display the local map.

The optional Alice mode matches the radar by serial number and uses the signed-in Yandex Station session to display named and typed zones, including exclusion zones when available. It fills in missing zone geometry from Matter and uses the local map if the Alice map is unavailable. Geometry reported by the selected source takes precedence over the display-only layout for that zone.

To supply a display-only layout for a missing polygon, edit the card, select a zone, and click or drag on the grid. To paint with a keyboard, focus the grid, move with the arrow keys, and press Space. You can hide a zone, erase cells, clear the selected zone, or undo the last drawing change. Select **Save** in the Home Assistant card editor to keep the layout. For physical changes, use **Edit zones** on the dashboard.

<details>
<summary>YAML-managed dashboards or resources</summary>

For resources managed in YAML, add `/yndx_presence/yndx-presence-card.js?v=1.2.2` to `lovelace.resources` with `type: module`. To add a device-based card by hand, set `type: custom:yndx-presence-card` and `device` to the Matter device's registry ID. Set `use_alice_map: true` to enable the optional Alice map. For map settings, use `zone_1` through `zone_5` with optional `name`, `hidden`, `color` (quoted `#RRGGBB`), and `cells` fields. For example, `zone_1: {name: Dining table, color: '#528bff'}`. Cells use zero-based row-major indices on a 20×20 grid. Existing rectangles defined by `x`, `y`, `width`, and `height` remain supported until you repaint the zone.

Existing entity-based cards continue to work and can be edited in YAML. For example:

```yaml
type: custom:yndx-presence-card
title: Kitchen presence
entity: binary_sensor.yndx_00525_occupancy_1
illuminance: sensor.yndx_00525_illuminance
zones:
  - entity: binary_sensor.yndx_00525_occupancy_2
    name: Dining table
    color: '#528bff'
    rect: {x: 12, y: 15, width: 35, height: 28}
  - entity: binary_sensor.yndx_00525_occupancy_3
    name: Counter
    rect: {x: 57, y: 22, width: 33, height: 58}
```

</details>

To identify which entity belongs to a detection zone, walk through your zones and check which entity changes in Home Assistant.

## Live positions

Live dots require Matter Server 1.6.1 or later and a device-based card. Select **Start tracking** in the top right of the card to begin one five-minute session for the radar. All cards for that radar share the session. Use **Stop tracking** to end it early. The card also displays coordinates when another app has already started reporting.

If Matter Server reports an unknown attribute, install the [optional Yandex cluster model](tools/matter-server/README.md) to start the stream from Home Assistant. The card clears its dots when the radar stops reporting positions. Room and zone occupancy remain available through Matter when tracking is off.

## Matter diagnostics

Administrators can run the following action from **Developer tools → Actions**.

```yaml
action: yndx_presence.radar_snapshot
data:
  read_device: true
```

The response includes the node's availability and radar attributes from the Matter server cache. Set `read_device: true` to include direct reads of vendor-specific attributes on the main endpoint and zone lists on every zone endpoint. If you have multiple YNDX-00525 sensors, specify a numeric `node_id` from the action's message. To compare readings, take one snapshot with the room empty and another with someone in a detection zone.

This project adapts parts of Andrew Rankin's [RAR/ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400) under the MIT license. See [LICENSE](LICENSE).
