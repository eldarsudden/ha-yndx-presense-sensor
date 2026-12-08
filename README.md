# Yandex YNDX-00525 (Matter) for Home Assistant

A presence map for the Yandex radar sensor, inspired by [ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400). The dashboard card highlights occupied zones using the sensor's existing Matter entities. The integration also adds an action that reads vendor-specific attributes through the existing Matter controller.

In version 0.1.0, you draw the map layout in the card configuration and set the sensor's detection zones in the Home with Alice app. Live position tracking and editing sensor zones from Home Assistant require further verification of Yandex's Matter attributes and commands.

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

Add `/yndx_presence/yndx-presence-card.js?v=0.1.0` to your dashboard resources as a JavaScript module. For dashboard resources managed in YAML, add the same URL to `lovelace.resources` with `type: module`.

Add the card using the dashboard's YAML editor. Use the occupancy and illuminance entity IDs from your Matter device page.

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

`entity` reports occupancy for the whole room. `zones` accepts up to five zone sensors. To identify which entity belongs to each detection zone, walk through the zones and check which entity changes in Home Assistant.

Adjust the example names and rectangles to match your room. All four `rect` values are percentages of the map. `x` and `y` are measured from the top-left corner. Zones without `rect` appear in the list below the map. `illuminance` is optional.

## Matter diagnostics

Administrators can run the following action from **Developer tools → Actions**.

```yaml
action: yndx_presence.radar_snapshot
data:
  read_device: true
```

The response includes the node's availability and radar attributes from the Matter server cache. Set `read_device: true` to include direct reads of vendor-specific attributes on the main endpoint. If you have multiple YNDX-00525 sensors, specify a numeric `node_id` from the action's message. To compare readings, take one snapshot with the room empty and another with someone in a detection zone.

This project adapts parts of Andrew Rankin's [RAR/ha-aqara-fp400](https://github.com/RAR/ha-aqara-fp400) under the MIT license. See [LICENSE](LICENSE).
