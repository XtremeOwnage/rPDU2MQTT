---
title: EG4 / LuxPower
---

# EG4 / LuxPower

EG4 and LuxPower hybrid inverters (FlexBOSS21, 18kPV, LXP) read over the inverter's RS485 port, through an RS485-to-Ethernet gateway. Nodes bind inverter fields as sources.

## Turn on the plugin

The plugin is off by default and does not load until enabled.

**System › Plugins**. Switch on **EG4 / LuxPower**, **Save**, restart.

## Add inverters

**Sources › EG4 / LuxPower**. Turn on **Enabled**, **+ Add** an inverter with its ID and the gateway's host, **Save**.

| Field | Setting | Default |
| --- | --- | --- |
| Enabled | `Plugins.eg4.Enabled` | off |
| Poll Interval Seconds | `PollIntervalSeconds` | `10` |
| Timeout Seconds | `TimeoutSeconds` | `5` |
| ID | `Inverters[].Id` | |
| Enabled | `Inverters[].Enabled` | on |
| Host | `Inverters[].Host` | |
| Port | `Inverters[].Port` | `4196` |
| Framing | `Inverters[].Framing`: `RtuOverTcp`, `Tcp` | `RtuOverTcp` |
| Unit ID | `Inverters[].UnitId` | `1` |

- **Test** reads status, SOC and PV power from each inverter.
- `RtuOverTcp`: the gateway passes Modbus RTU through. `Tcp`: the gateway converts to Modbus TCP.
- The gateway answers one reader at a time. Do not point a Modbus connection and this plugin at the same gateway.

## Bind a node

**Nodes › Edit**, add a binding, set **Type** to **EG4 / LuxPower inverter**, pick the metric, then the field. The field list shows live values and only fields that fit the metric.

```yaml
Sources:
  - Type: eg4
    Metric: realpower
    Settings:
      Field: pv1_power
      Device: flexboss   # only when more than one inverter is configured
```

Daily energy fields need **Counter** set to `period`; totals need `lifetime`. Daily fields are withheld while the inverter clock is more than 10 minutes off local time (the counters reset at the inverter's midnight).

## Fields

| Field | Metric | Register |
| --- | --- | --- |
| `pv1_power`, `pv2_power`, `pv3_power` | realpower | 7, 8, 9 |
| `pv_power` | realpower | 7 + 8 + 9 |
| `pv1_voltage`, `pv2_voltage`, `pv3_voltage` | voltage | 1, 2, 3 |
| `pv1_current`, `pv2_current`, `pv3_current` | current | power ÷ voltage |
| `battery_charge_power`, `battery_discharge_power` | realpower | 10, 11 |
| `battery_power` | realpower | 11 − 10; bind with Direction `split` |
| `battery_voltage` | voltage | 4 |
| `battery_current` | current | 98 |
| `battery_soc`, `battery_soh` | soc, percent | 5 |
| `grid_import_power`, `grid_export_power` | realpower | 27, 26 |
| `grid_power` | realpower | 27 − 26; bind with Direction `split` |
| `grid_import_power_l1`, `_l2` / `grid_export_power_l1`, `_l2` | realpower | 203, 204 / 201, 202 |
| `grid_voltage`, `grid_voltage_l1`, `grid_voltage_l2` | voltage | 12, 193, 194 |
| `grid_frequency` | frequency | 15 |
| `inverter_power`, `inverter_power_l1`, `_l2` | realpower | 16, 197, 198 |
| `rectifier_power`, `rectifier_power_l1`, `_l2` | realpower | 17, 199, 200 |
| `inverter_current` | current | 18 |
| `load_power` | realpower | 170 |
| `smart_load_power` | realpower | 232 |
| `ac_couple_power` | realpower | 153 |
| `eps_power`, `eps_power_l1`, `eps_power_l2` | realpower | 24, 129, 130 |
| `eps_apparent_power` | apparentpower | 25 |
| `eps_voltage`, `eps_voltage_l1`, `eps_voltage_l2` | voltage | 20, 127, 128 |
| `eps_frequency` | frequency | 23 |
| `generator_power`, `generator_voltage`, `generator_frequency` | realpower, voltage, frequency | 123, 121, 122 |
| `*_energy_today` (pv1–3, pv, inverter, ac_charge, battery_charge, battery_discharge, eps, grid_export, grid_import, load, generator) | energy, period | 28–37, 171, 124 |
| `*_energy_total` (same set) | energy, lifetime | 40–59, 172, 125 |
| `internal_temperature`, `radiator_temperature_1`, `_2`, `battery_temperature` | temperature | 64, 65, 66, 67 |

Input registers, function 0x04, read in blocks that do not cross a 40-register boundary. Register map from [pylxpweb](https://github.com/joyfulhouse/pylxpweb) (MIT).
