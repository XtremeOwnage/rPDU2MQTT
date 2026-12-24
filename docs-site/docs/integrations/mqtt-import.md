---
title: MQTT Import
---

# MQTT Import

Create energy-flow nodes from readings other integrations already publish to the broker.

## In the GUI

**Integrations › MQTT Import**.

![MQTT Import with scanned readings](../assets/screenshots/mqtt-import.webp)

1. Pick a source: **Home Assistant discovery**, **ESPHome topics**, **ESPHome (multi-channel) topics**, **Z-Wave JS topics**, or a custom profile.
2. **Scan broker**.
3. Tick readings. Set the unit per metric and **lifetime** or **period** for energy counters.
4. **Wire as**: `drawn from` a feeder, or not wired.
5. **Tag as**: tag for every imported node (default `imported`).
6. **Add selected**, then **Save**.

- One node per device, one binding per metric.
- Two devices that are the legs of one 240 V breaker: see [240 V breakers](#240-v-breakers).
- Appliances are imported as loads.
- **Copy this profile to config** copies a built-in profile into `Mqtt.ImportProfiles` for editing.

### 240 V breakers

![Two channels imported as one breaker](../assets/screenshots/mqtt-import-240v.webp)

1. Tick the two devices, one per leg.
2. **Import as**: an existing two-pole breaker, or **New breaker in** a panel with its slots and name.
3. **Swap legs** if leg 1 and leg 2 are the wrong way round.
4. **Add selected**, then **Save**.

The breaker is one node. Needs a panel on **Breaker Panels**.

## Custom profiles

For publishers with no discovery. Add under **Integrations › MQTT › Import Profiles**.

| Field | |
| --- | --- |
| `Name` | Name in the source list |
| `Filter` | Subscription, for example `tele/#` |
| `Pattern` | Topic shape with `{device}` and `{measure}`, `+` for any segment |
| `JsonField` | Field holding the value, dotted for nesting. Blank = bare number |
| `Metrics` | Map of captured `{measure}` to metric. Unlisted measures are ignored |
| `Tags` | Tags added to every node from this profile |

```yaml
Mqtt:
  ImportProfiles:
    - Name: Plugs
      Filter: tele/#
      Pattern: tele/{device}/SENSOR/{measure}
      Metrics:
        Power: realpower
      Tags: [plugs]
```
