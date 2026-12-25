---
title: Plugins
---

# Plugins

## In the GUI

**System › Plugins**. One switch per plugin found, bundled or in `/app/plugins`, with its description and what it provides: PDU source, node value source, destination, history provider, outlet control, GUI pages. Changes apply on **Save** and a restart.

Filters above the list:

| Filter | Options |
| --- | --- |
| Text | Name or description |
| Kind (checkboxes) | Any of the ticked: Sources, Destinations, History, Outlet control, GUI pages |
| State (radio buttons) | All, Loaded, Not loaded, Failed |

![Plugins page](../assets/screenshots/plugins.webp)

| Field | Meaning |
| --- | --- |
| Switch | Off: the plugin's DLL is not loaded at startup |
| Version | The plugin assembly's version |
| Bundled / External | Shipped with the bridge, or from `/app/plugins` |
| Loaded / Not loaded / Failed | State in the running process |

- Every plugin is on by default, except **TP-Link Kasa** and **EG4 / LuxPower**, which load only when switched on.
- With **Vertiv rPDU** off, its pages (**Vertiv rPDU**, **Overrides**, **PDU Data**, **PDU Control**, **Paths**) are hidden.
- With **EmonCMS** off, its page is hidden, nodes cannot read EmonCMS feeds, and `emoncms` is no longer a history backend. Its settings are kept.
- **Locations** off: no Floor Plans, place pickers, place totals or area sync. Settings kept. `floorplan` reads as `locations`.
- **Kiosk** off: `/kiosk` answers 404. Settings kept.

## In YAML

```yaml
DisabledPlugins:
  - vertiv
```

Each entry is a plugin folder name (`vertiv`, `tigo`, `emoncms`, `iotawatt`, `locations`, `kiosk`) or, for a loose DLL in `/app/plugins`, its file name without `.dll`. Case-insensitive.

Off-by-default plugins load only when listed under `EnabledPlugins`:

```yaml
EnabledPlugins:
  - kasa
  - eg4
```
