# Yandex YNDX-00525 (Matter) for Home Assistant

A presence map for the Yandex radar sensor, inspired by [ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400). The dashboard card highlights occupied zones using the sensor's existing Matter entities. The integration also adds an action that reads vendor-specific attributes through the existing Matter controller.

Set the sensor's detection zones in the Home with Alice app. With the optional [Yandex Station integration](https://github.com/AlexxIT/YandexStation) loaded and signed in to the same home, the card reads the matching radar's configured zone names and available polygons. Matter supplies the occupancy states and any active live target reports.

## Requirements

Home Assistant 2026.12 or later with the Matter integration running and the YNDX-00525 already paired over Matter.

<!-- ha-marketplace:exclude-start -->

## Installation

[![Open Yandex YNDX-00525 in Home Assistant Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=eldarsudden&repository=ha-yndx-presense-sensor&category=integration)

Open the repository in Marketplace, add it as a custom integration if prompted, and select **Install**. You can also use **Settings → Marketplace → Add from link** with this repository's URL. For a manual installation, copy `custom_components/yndx_presence` to the `custom_components` directory in your Home Assistant configuration.

<!-- ha-marketplace:exclude-end -->

## Setup

Restart Home Assistant after installation. Go to **Settings → Devices & services → Add integration** and select **Yandex YNDX-00525 (Matter)**.

<!-- ha-marketplace:exclude-start -->

[![Set up Yandex YNDX-00525 after installation](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=yndx_presence)

<!-- ha-marketplace:exclude-end -->

The integration registers the card resource automatically. Reload the dashboard if it was open during setup. Edit your dashboard, select **Add card**, and choose **Yandex YNDX-00525 Presence**.

If there is one YNDX-00525 on Matter, the card selects it automatically. If there are several, select a device for each card. The card finds the selected device's room occupancy, zone occupancy, and illuminance entities, including renamed entities.

Select **Device** in the card header to open that radar's device page in Home Assistant.

The card matches the Matter radar to the Yandex device by serial number, so each card uses the selected radar's zones. The map uses the reported field of view, grid spacing, sensor position, and range. The layer buttons show detection, exclusion, or monitoring geometry when Yandex provides it. A zone can appear in the list with only a name if the radar does not report its slot as empty. When Yandex provides the polygon, it takes precedence over any local layout for that zone.

To supply a display-only layout for a missing polygon, edit the card, select a zone, and click or drag on the grid. To paint with a keyboard, focus the grid, move with the arrow keys, and press Space. You can hide a zone, erase cells, clear the selected zone, or undo the last drawing change. Select **Save** in the Home Assistant card editor to keep the layout.

<details>
<summary>YAML-managed dashboards or resources</summary>

For resources managed in YAML, add `/yndx_presence/yndx-presence-card.js?v=0.5.1` to `lovelace.resources` with `type: module`. To add a device-based card by hand, set `type: custom:yndx-presence-card` and `device` to the Matter device's registry ID. For map settings, use `zone_1` through `zone_5` with optional `name`, `hidden`, and `cells` fields. Cells use zero-based row-major indices on a 20×20 grid. Existing rectangles defined by `x`, `y`, `width`, and `height` remain supported until you repaint the zone.

Existing entity-based cards continue to work and can be edited in YAML. For example:

```yaml
type: custom:yndx-presence-card
title: Kitchen presence
entity: binary_sensor.yndx_00525_occupancy_1
illuminance: sensor.yndx_00525_illuminance
zones:
  - entity: binary_sensor.yndx_00525_occupancy_2
    name: Dining table
    rect: {x: 12, y: 15, width: 35, height: 28}
  - entity: binary_sensor.yndx_00525_occupancy_3
    name: Counter
    rect: {x: 57, y: 22, width: 33, height: 58}
```

</details>

To identify which entity belongs to a detection zone, walk through your zones and check which entity changes in Home Assistant.

## Live positions

Live dots require Matter Server 1.6.1 or later and a device-based card. Select **Start tracking** to begin one five-minute session for the radar. All cards for that radar share the session. Use **Stop tracking** to end it early. The card also displays coordinates when another app has already started reporting.

If Matter Server reports an unknown attribute, install the [optional Yandex cluster model](tools/matter-server/README.md) to start the stream from Home Assistant. The card clears its dots when the radar stops reporting positions. Room and zone occupancy remain available through Matter when tracking is off.

## Matter diagnostics

Administrators can run the following action from **Developer tools → Actions**.

```yaml
action: yndx_presence.radar_snapshot
data:
  read_device: true
```

The response includes the node's availability and radar attributes from the Matter server cache. Set `read_device: true` to include direct reads of vendor-specific attributes on the main endpoint. If you have multiple YNDX-00525 sensors, specify a numeric `node_id` from the action's message. To compare readings, take one snapshot with the room empty and another with someone in a detection zone.

This project adapts parts of Andrew Rankin's [RAR/ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400) under the MIT license. See [LICENSE](LICENSE).
