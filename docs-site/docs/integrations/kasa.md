---
title: TP-Link Kasa
---

# TP-Link Kasa

Kasa plugs and power strips (HS300, KP303, HS110, KP115, HS103 and other IOT-protocol models) read and switched over the local network. Each device appears like a PDU: one device with its outlets, published to MQTT and Home Assistant.

## Turn on the plugin

The plugin is off by default and does not load until enabled.

**System › Plugins**. Switch on **TP-Link Kasa**, **Save**, restart.

## Add devices

**Sources › TP-Link Kasa**. Turn on **Enabled**, **+ Add** a device with its ID and host, **Save**.

![TP-Link Kasa settings page](../assets/screenshots/kasa.webp)

| Field | Setting | Default |
| --- | --- | --- |
| Enabled | `Plugins.kasa.Enabled` | off |
| Poll Interval Seconds | `PollIntervalSeconds` | `10` |
| Timeout Seconds | `TimeoutSeconds` | `5` |
| ID | `Devices[].Id` | |
| Enabled | `Devices[].Enabled` | on |
| Host | `Devices[].Host` | |
| IP Version | `Devices[].IpVersion`: `Auto`, `PreferIPv4`, `PreferIPv6` | `Auto` |
| Protocol | `Devices[].Protocol`: `Auto`, `Legacy`, `Klap` | `Auto` |
| Username | `Devices[].Username`: TP-Link account email; Auto or Klap only | |
| Password | `Devices[].Password`; Auto or Klap only | |
| Actions Enabled | `Devices[].ActionsEnabled`: off is monitor only | off |

- **IP Version**: the address tried first when the host is a name; the other is the fallback. `Auto` tries IPv4 first.
- **Test** reads each device's model, firmware, protocol and outlet count.
- `Auto` tries the legacy protocol on TCP 9999, then KLAP on port 80.
- KLAP (newer firmware, e.g. HS300 hardware 2.0) needs the TP-Link account the device is registered to.

## Kasa Devices page

**Sources → TP-Link Kasa → Kasa Devices** lists each device with its outlets and live readings.

![Kasa Devices page](../assets/screenshots/kasa-devices.webp)

| Field | Setting |
| --- | --- |
| All Kasa devices | `DeviceTags`: tags for every Kasa device |
| All Kasa outlets | `OutletTags`: tags for every Kasa outlet |
| Name | stored on the device or outlet itself; Enter or leaving the box saves it |
| State | On or Off; a button when **Actions Enabled** is on |
| Upstream | `Devices[].Upstream`: the flow node that feeds the device; its outlets follow it |
| Location | `Devices[].Location`: a Locations room, area, floor or site; sets the Home Assistant area for a room |
| Tags | the device's own tags |
| Its outlets | tags for all of the device's outlets |
| Outlet Location | `Devices[].Outlets[]`: overrides the device's location for that outlet |
| Outlet Tags | the outlet's own tags |

Name and State change the device right away. The rest are settings: press **Save**.

## Readings

| Measurement | Units | Devices |
| --- | --- | --- |
| `realPower` | W | metered (HS300, HS110, KP115, KP125, EP25) |
| `current` | A | metered |
| `voltage` | V | metered |
| `energy` | kWh | metered; the device's lifetime counter |
| state | `on` / `off` | all |

A metered strip or plug also reports `total` (sum of its outlets) under `rPDU2MQTT/<id>/entity/total/...`; the energy flow uses it as the device's own reading.

Outlets are numbered from 0 in topics (`rPDU2MQTT/<id>/outlets/0/...`). A single plug is one outlet.

## Switching

Needs **Actions Enabled** on the device.

- **Kasa Devices** and **PDU Control** list each outlet with On and Off.
- Home Assistant gets an on/off switch per outlet.
- MQTT: publish `on` or `off` to `rPDU2MQTT/<id>/outlets/<n>/set`.
- Reboot, delays and power-on action are not supported.

## In YAML

```yaml
EnabledPlugins:
  - kasa
Plugins:
  kasa:
    Enabled: true
    Devices:
      - { Id: rack-strip, Host: 10.0.0.50, ActionsEnabled: true, Upstream: "outlet:rack_pdu_1:3", Location: office }
      - Id: desk-strip
        Host: 10.0.0.53
        Outlets:
          - { Outlet: 3, Location: garage }
      - { Id: freezer, Host: 10.0.0.51 }
      - { Id: office-strip, Host: 10.0.0.52, Protocol: Klap, Username: me@example.com, Password: secret }
```
