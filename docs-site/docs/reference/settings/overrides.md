---
title: Overrides
---

# Overrides

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Rename, retype or hide what the PDUs report.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `Overrides` | object |  | Rename, retype or hide what the PDUs report. |
| `Overrides.PDU` | object |  | Change how the PDU itself is named and shown. |
| `Overrides.PDU.ID` | string |  | ID to use in topics and entity IDs instead of the PDU's own. |
| `Overrides.PDU.Name` | string |  | Name to show instead of the PDU's own. |
| `Overrides.PDU.Enabled` | bool |  | Turn off to stop publishing this one. |
| `Overrides.PDU.Make` | string |  | Manufacturer shown in Home Assistant (e.g. 'Dell'). Applies to devices, outlets and groups. |
| `Overrides.PDU.Model` | string |  | Model shown in Home Assistant (e.g. 'PowerEdge R730xd'). Applies to devices, outlets and groups. |
| `Overrides.Devices` | map |  | Change how each device and its outlets are named and shown. |
| `Overrides.Devices.<name>.Outlets` | map |  | Change how each outlet is named and shown. |
| `Overrides.Devices.<name>.Outlets.<name>.ID` | string |  | ID to use in topics and entity IDs instead of the PDU's own. |
| `Overrides.Devices.<name>.Outlets.<name>.Name` | string |  | Name to show instead of the PDU's own. |
| `Overrides.Devices.<name>.Outlets.<name>.Enabled` | bool |  | Turn off to stop publishing this one. |
| `Overrides.Devices.<name>.Outlets.<name>.Make` | string |  | Manufacturer shown in Home Assistant (e.g. 'Dell'). Applies to devices, outlets and groups. |
| `Overrides.Devices.<name>.Outlets.<name>.Model` | string |  | Model shown in Home Assistant (e.g. 'PowerEdge R730xd'). Applies to devices, outlets and groups. |
| `Overrides.Devices.<name>.ID` | string |  | ID to use in topics and entity IDs instead of the PDU's own. |
| `Overrides.Devices.<name>.Name` | string |  | Name to show instead of the PDU's own. |
| `Overrides.Devices.<name>.Enabled` | bool |  | Turn off to stop publishing this one. |
| `Overrides.Devices.<name>.Make` | string |  | Manufacturer shown in Home Assistant (e.g. 'Dell'). Applies to devices, outlets and groups. |
| `Overrides.Devices.<name>.Model` | string |  | Model shown in Home Assistant (e.g. 'PowerEdge R730xd'). Applies to devices, outlets and groups. |
| `Overrides.Measurements` | map |  | Change how each measurement is named, or turn it off. |
| `Overrides.Measurements.<name>.ID` | string |  | ID to use in topics and entity IDs instead of the PDU's own. |
| `Overrides.Measurements.<name>.Name` | string |  | Name to show instead of the PDU's own. |
| `Overrides.Measurements.<name>.Enabled` | bool |  | Turn off to stop publishing this one. |
| `Overrides.Measurements.<name>.Make` | string |  | Manufacturer shown in Home Assistant (e.g. 'Dell'). Applies to devices, outlets and groups. |
| `Overrides.Measurements.<name>.Model` | string |  | Model shown in Home Assistant (e.g. 'PowerEdge R730xd'). Applies to devices, outlets and groups. |
| `Overrides.OneviewGroups` | object |  | Change how OneView groups are named and shown. |
| `Overrides.OneviewGroups.Measurements` | map |  | Change how each group measurement is named, or turn it off. |
| `Overrides.OneviewGroups.Measurements.<name>.ID` | string |  | ID to use in topics and entity IDs instead of the PDU's own. |
| `Overrides.OneviewGroups.Measurements.<name>.Name` | string |  | Name to show instead of the PDU's own. |
| `Overrides.OneviewGroups.Measurements.<name>.Enabled` | bool |  | Turn off to stop publishing this one. |
| `Overrides.OneviewGroups.Measurements.<name>.Make` | string |  | Manufacturer shown in Home Assistant (e.g. 'Dell'). Applies to devices, outlets and groups. |
| `Overrides.OneviewGroups.Measurements.<name>.Model` | string |  | Model shown in Home Assistant (e.g. 'PowerEdge R730xd'). Applies to devices, outlets and groups. |
| `Overrides.OneviewGroups.Overrides` | map |  | Change each group's ID and name, or turn it off. |
| `Overrides.OneviewGroups.Overrides.<name>.ID` | string |  | ID to use in topics and entity IDs instead of the PDU's own. |
| `Overrides.OneviewGroups.Overrides.<name>.Name` | string |  | Name to show instead of the PDU's own. |
| `Overrides.OneviewGroups.Overrides.<name>.Enabled` | bool |  | Turn off to stop publishing this one. |
| `Overrides.OneviewGroups.Overrides.<name>.Make` | string |  | Manufacturer shown in Home Assistant (e.g. 'Dell'). Applies to devices, outlets and groups. |
| `Overrides.OneviewGroups.Overrides.<name>.Model` | string |  | Model shown in Home Assistant (e.g. 'PowerEdge R730xd'). Applies to devices, outlets and groups. |
