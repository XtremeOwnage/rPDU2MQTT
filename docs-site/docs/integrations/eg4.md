---
title: EG4 / LuxPower
---

# EG4 / LuxPower

EG4 and LuxPower hybrid inverters (FlexBOSS21, 18kPV, LXP) and the EG4 GridBOSS, read through an RS485-to-Ethernet gateway or the device's WiFi dongle. Nodes bind device fields as sources.

## Turn on the plugin

The plugin is off by default and does not load until enabled.

**System › Plugins**. Switch on **EG4 / LuxPower**, **Save**, restart.

## Add devices

**Sources › EG4 / LuxPower**. Turn on **Enabled**, **+ Add** a device with its ID, model, framing and host, **Save**.

| Field | Setting | Default |
| --- | --- | --- |
| Enabled | `Plugins.eg4.Enabled` | off |
| Poll Interval Seconds | `PollIntervalSeconds` | `10` |
| Timeout Seconds | `TimeoutSeconds` | `5` |
| ID | `Inverters[].Id` | |
| Enabled | `Inverters[].Enabled` | on |
| Model | `Inverters[].Model`: `Inverter`, `GridBoss` | `Inverter` |
| Framing | `Inverters[].Framing`: `RtuOverTcp`, `Tcp`, `Dongle` | `RtuOverTcp` |
| Host | `Inverters[].Host` | |
| IP Version | `Inverters[].IpVersion`: `Auto`, `PreferIPv4`, `PreferIPv6` | `Auto` |
| Port | `Inverters[].Port` | `0`: 4196 for a gateway, 8000 for a dongle |
| Unit ID | `Inverters[].UnitId` (gateway) | `1` |
| Dongle Serial | `Inverters[].DongleSerial` (dongle) | |
| Device Serial | `Inverters[].DeviceSerial` (dongle) | from the first reply |
| Encrypted | `Inverters[].Encrypted` (dongle) | on |

- **IP Version**: the address tried first when the host is a name; the other is the fallback. `Auto` tries IPv4 first.
- **Test** reads status, SOC and PV power from each inverter, and grid voltage and power from a GridBOSS.
- `RtuOverTcp`: the gateway passes Modbus RTU through. `Tcp`: the gateway converts to Modbus TCP. `Dongle`: the WiFi dongle's local port 8000.
- **Encrypted**: on for "E Wi-Fi ENC" dongles (TLS-PSK keyed from the dongle serial), off for older dongles.
- A gateway or dongle answers one reader at a time. Do not point another client at the same one.

## Bind a node

**Nodes › Edit**, add a binding, set **Type** to **EG4 / LuxPower inverter**, pick the metric, then the field. The field list shows live values and only fields that fit the metric.

```yaml
Sources:
  - Type: eg4
    Metric: realpower
    Settings:
      Field: pv1_power
      Device: flexboss   # needed for a GridBOSS, or when more than one inverter is configured
```

Daily energy fields need **Counter** set to `period`; totals need `lifetime`. Daily fields are read as counters: the daily total starts at local midnight and resets are detected, so the inverter clock does not matter.

## Inverter fields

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

## GridBOSS fields

Grid power and grid current are signed: `+` import, `−` export. Voltage, current and power fields also have `_l1` and `_l2`; energy fields are whole-device totals.

| Field | Metric | Register |
| --- | --- | --- |
| `grid_voltage`, `ups_voltage`, `gen_voltage` | voltage | 1, 2, 3 (legs 4–9) |
| `grid_current_l1`, `load_current_l1`, `gen_current_l1`, `ups_current_l1` (and `_l2`) | current | 10–17 (grid sign from 26–27) |
| `smart_port1_current_l1` … `smart_port4_current_l2` | current | 18–25 |
| `grid_power`, `load_power`, `gen_power`, `ups_power` | realpower | 26–33 |
| `smart_port1_power` … `smart_port4_power` | realpower | 34–41 |
| `load_energy_today`, `ups_energy_today`, `grid_export_energy_today`, `grid_import_energy_today` | energy, period | 42–49 |
| `smart_port1_energy_today` … `smart_port4_energy_today` | energy, period | 52–59 |
| `ac_couple1_energy_today` … `ac_couple4_energy_today` | energy, period | 60–67 |
| `load_energy_total`, `ups_energy_total`, `grid_export_energy_total`, `grid_import_energy_total` | energy, lifetime | 68–83 |
| `smart_port1_energy_total` … `smart_port4_energy_total` | energy, lifetime | 88–103 |
| `ac_couple1_energy_total` … `ac_couple4_energy_total` | energy, lifetime | 104–119 |
| `grid_frequency`, `gen_frequency`, `phase_lock_frequency` | frequency | 129, 130, 128 |
