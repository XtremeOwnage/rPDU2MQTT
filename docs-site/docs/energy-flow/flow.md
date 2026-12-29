---
title: Flow diagrams
---

# Flow diagrams

## Flow

**Dashboards › Flow**.

=== "Sankey"

    ![Sankey diagram](../assets/screenshots/flow-sankey.webp)

=== "Sunburst"

    ![Sunburst diagram](../assets/screenshots/flow-sunburst.webp)

=== "Treemap"

    ![Treemap diagram](../assets/screenshots/flow-treemap.webp)

=== "Map"

    ![Map](../assets/screenshots/flow-map.webp)

| Control | Options |
| --- | --- |
| View | Sankey, Sunburst, Treemap, [Map](#map). Sunburst and Treemap draw two charts from the hub node: Sources (what feeds it) and Destinations (what it feeds). |
| Colours | Solar yellow, grid import red, grid export green, battery blue, in every view |
| Metric | Power (W), Energy (kWh), Cost ($), Apparent (VA), Current (A) |
| Showing | The whole diagram, or one node and everything under it |
| Historical (header) | Show a [past time](../system/history.md#showing-the-past) |
| View menu | Hide small branches (**Adaptive** hides up to 5% of the total, only when the diagram does not fit), ribbon style (curved, wiring, wiring rounded), map direction (vertical, horizontal, or auto for whichever is larger), hide empty, hide no data, animate flow, circuit load (Map with Current) |
| Export | Save the whole drawing as PNG or SVG, in the current theme |
| Refresh | Redraw now |

Mouse:

| Action | Result |
| --- | --- |
| Hover | Node value, readings (apparent power, current, voltage, power factor, frequency, energy), feeders and what it feeds |
| Click or right-click a node | **Trace its supply**, **Last 7 days…**, **History…**, **Drill into this**, **Clear the trace**, **Edit this node** |
| Click a group | Expand or collapse it |
| Double-click a node | Drill into it. Double-click the top node to go back one level. |
| Right-click the canvas | Clear trace, fit, refresh |
| Drag / Ctrl + scroll | Pan / zoom. **Fit** resets. |

![Node menu](../assets/screenshots/flow-node-menu.webp)

- **Energy (kWh)** is today's energy (`energy_d`). See [Totals and counters](totals.md).
- **Cost ($)** uses `Gui.EnergyPrice`.
- **Current (A)** is worked out per leg of a split-phase service. A node on both legs is labelled with each leg's amps, and ribbons are sized by both legs together. A node is marked ⚠ when either leg does not add up.
    - A node bound to `current_l1` / `current_l2` uses those readings.
    - A breaker's leg comes from its slot. Rows alternate L1, L2 from the top of the panel, and both columns of a row are on the same leg. A double-pole breaker is on both legs, at each pole's clamp reading.
    - Other nodes take the legs of what feeds them. A node with no feeder is on both legs.
    - PV and batteries are DC and show their own current. Inverters are not marked ⚠ in amps.
    - `/api/flow?metric=current_l1` and `current_l2` return one leg.
- Nodes marked **⚠** have more leaving than arriving. A banner lists sources being withheld and why.
- **Last 7 days…** opens **History…** on the last 7 days.
- **History…** charts the last hour, 6 hours, 24 hours, 7 days or 30 days, with what the node feeds broken out.

## Map

**Dashboards › Flow**, view **Map**. A card per node, with the outlet and load on each cable. The metric, node, history and View menu work as in the other views. Ribbon style does not apply.

=== "Vertical"

    ![Map, vertical](../assets/screenshots/flow-map.webp)

=== "Horizontal"

    ![Map, horizontal, with the View menu open](../assets/screenshots/flow-map-horizontal.webp)

- Cable width is proportional to the load. The largest load on the map has the widest cable. Arrows point the way the energy goes.
- Solar, grid, battery, each panel and each PDU with its loads are bordered regions. Grid import and battery are left of the node they connect to, grid export right.
- A node whose inputs are in [series](index.md#series-and-parallel) is drawn as the frame around them. The inputs are joined in link order, and the node's own cable leaves from the bottom of the frame, nearest to where it goes. Inputs in parallel share a bordered region.

    ![Two strings in parallel on MPPT 1](../assets/screenshots/flow-map-wiring.webp)

- Colors follow the node type: solar yellow, grid import red, grid export green, battery blue.

### Circuit load

Metric **Current (A)**, then **View › Circuit load**. Each circuit shows its current as a percent of its rating, and the cables are colored by it.

![Map with Circuit load on](../assets/screenshots/flow-map-load.webp)

| Color | Load |
| --- | --- |
| Green | Under 60% |
| Yellow | 60% to 80% |
| Red | 80% and over |
| Gray | No rating or no reading |

The rating is the lower of **Rating (A)** and what **Wire gauge** carries, both set on the [breaker](panels.md#breakers). With only one set, that one is used.

| Wire | Copper | Aluminium |
| --- | --- | --- |
| 14 AWG | 15 A | |
| 12 AWG | 20 A | 15 A |
| 10 AWG | 30 A | 25 A |
| 8 AWG | 40 A (50 A) | 35 A (40 A) |
| 6 AWG | 55 A (65 A) | 40 A (50 A) |
| 4 AWG | 70 A (85 A) | 55 A (65 A) |
| 2 AWG | 95 A (115 A) | 75 A (90 A) |
| 1/0 AWG | 150 A | 120 A |
| 2/0 AWG | 175 A | 135 A |
| 4/0 AWG | 230 A | 180 A |

In brackets: 75 °C wire types such as THHN, THWN and XHHW. Sizes are from NEC Table 310.16 and 240.4(D), up to 750 kcmil. Metric sizes are not read.

### Circuit alerts

**System › Energy Settings › Circuit alerts**. Turn alerts on or off and set the percent that raises one. An alert is on **Overview**, **System › Status** and the kiosk header while the circuit is at or over that percent.

![Alert for an overloaded circuit on Overview](../assets/screenshots/circuit-alert.webp)

| Alert | Load | Color |
| --- | --- | --- |
| High load | From the set percent to 100% | Amber |
| Overloaded | 100% and over | Red |

### Status

Status is the bar at the left of each card.

| Status | Meaning |
| --- | --- |
| On | Reporting |
| Degraded | PDU warning, one of two feeds down, or partly reporting |
| Alarm | PDU alarm or outlet relay failure |
| Off | Outlet switched off |
| No data | No reading, or the PDU stopped reporting |

- Outlets with the same name are one device with several feeds. `Outlet N` names are not combined.

    ![Two PDUs, with Server 1 fed by both](../assets/screenshots/flow-map-devices.webp)

- An outlet linked to another PDU on [Hierarchy](#hierarchy) is drawn as the cable to it.
- Scroll or pinch to zoom, drag to pan, Shift + scroll to move sideways. **⤢** fits the map to the page.
- **Find** highlights cards by name or node ID.
- Click a card, then **Trace**, to highlight what feeds it and what it feeds.

    ![Backup server traced back to the solar strings](../assets/screenshots/flow-map-trace.webp)

- Double-click the background to leave a drilled-in node.
- A card already shown stays when its load drops, until the view changes.

## Hierarchy

**Energy Setup › Hierarchy**. Drag-and-drop editor for links. Energy flows left to right.

![Hierarchy editor](../assets/screenshots/hierarchy.webp)

- Drop a node onto another to make that node its feeder.
- Drag from a node's right handle to another node to add a feed.
- **✕** on a link removes it. Double-click a node to rename it.
- PDU → outlet links are dashed and automatic.
- **Save** applies.

## Roll-up

**Dashboards › Roll-up**. Every node's rolled-up value per metric.

![Roll-up page](../assets/screenshots/roll-up.webp)

## Energy Settings

**System › Energy Settings**.

![Energy Settings page](../assets/screenshots/flow-settings.webp)

| Field | Setting | Default |
| --- | --- | --- |
| Export tiers to MQTT | `EnergyFlow.MqttExport` | off |
| Topic | `EnergyFlow.MqttTopicTemplate` | `{parent}/energyflow/{id}` |
| Track daily totals | `EnergyFlow.Aggregation.TrackPeriods` | on |
| Day ends at | `EnergyFlow.Aggregation.PeriodStartHour` | `0` |
| Time zone | `EnergyFlow.Aggregation.PeriodTimeZone` | host zone |
| Infer from a single supply path | `EnergyFlow.InferFromConservation` | on |
| Derive kWh from power | `EnergyFlow.Aggregation.Enabled` | off |
| Alert when a circuit reaches | `EnergyFlow.CircuitAlerts.Enabled` | on |
| % of its breaker or wire rating | `EnergyFlow.CircuitAlerts.Percent` | `100` |

Topic placeholders: `{parent}`, `{id}`, `{label}`, `{kind}`, `{metric}`, `{units}`.

Hide empty, Hide small, Unmeasured load and Animate flow are per-browser settings on the Flow page.

```yaml
EnergyFlow:
  MqttExport: true
  MqttTopicTemplate: "{parent}/energyflow/{id}"
  InferFromConservation: true
  Aggregation:
    Enabled: true
    TrackPeriods: true
    PeriodTimeZone: America/Chicago
    PeriodStartHour: 0
```
