---
title: Home Assistant
---

# Home Assistant

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

MQTT discovery, and the connection to Home Assistant's API.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `HomeAssistant` | object |  | MQTT discovery, and the connection to Home Assistant's API. |
| `HomeAssistant.DiscoveryEnabled` | bool |  | Create this bridge's devices and entities in Home Assistant automatically, over MQTT. |
| `HomeAssistant.Url` | string |  | Home Assistant base URL, e.g. http://homeassistant.local:8123 . Used by everything that talks to Home Assistant's API: the Energy Dashboard sync, rooms as areas, entity bindings and history. |
| `HomeAssistant.Token` | string (secret) |  | Home Assistant long-lived access token (or set RPDU2MQTT_HASS_TOKEN). |
| `HomeAssistant.DiscoveryTopic` | string |  | Must match the discovery prefix set in Home Assistant's MQTT integration. |
| `HomeAssistant.DiscoveryInterval` | int |  | How often (seconds) to republish discovery. 0 = run once at startup until restarted. |
| `HomeAssistant.DiscoveryRetain` | bool |  | Keep discovery messages on the broker, so entities come back right after Home Assistant restarts. |
| `HomeAssistant.SensorExpireAfterSeconds` | int |  | expire_after (seconds) applied to sensors; after this long without an update Home Assistant marks them unavailable. |
| `HomeAssistant.GroupMemberNameTemplate` | string | `{device} — Outlet {number} ({outlet})` | Name template for a group's mirrored member switches. Placeholders: {device}, {outlet}, {number}, {group}. |
| `HomeAssistant.GroupMemberObjectIdTemplate` | string | `{serial}_outlet_{number}` | Stable entity/object_id template for a group's mirrored member switches. Placeholders: {serial}, {number}, {device}, {group}. |
| `HomeAssistant.EnergyDashboard` | object |  | Auto-configure Home Assistant's Energy Dashboard 'devices' (with upstream relationships) from the energy-flow hierarchy, via HA's WebSocket API. |
| `HomeAssistant.EnergyDashboard.Enabled` | bool | `false` | Sync the energy-flow hierarchy into HA's Energy Dashboard via its API. Requires HomeAssistant.Url and Token. |
| `HomeAssistant.EnergyDashboard.NodeTags` | object |  | Choose which nodes go to the Energy Dashboard by their tags. Empty sends every node. |
| `HomeAssistant.EnergyDashboard.NodeTags.Include` | list |  | Send only nodes with at least one of these tags. Empty sends every node. |
| `HomeAssistant.EnergyDashboard.NodeTags.Exclude` | list |  | Never send nodes with any of these tags, even if Include matches. |
| `HomeAssistant.EnergyDashboard.EnergyMeasurementType` | string | `energy` | The measurement that holds each entity's running kWh total, which the Energy Dashboard reads. |
| `HomeAssistant.EnergyDashboard.ExcludeDeviceKinds` | list |  | Kinds of node to leave out of the dashboard's list of individual devices. Grid, solar, battery and inverter are left out by default because they are not loads. Empty lists every node. |
