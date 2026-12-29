---
title: Energy flow
---

# Energy flow

A hierarchy of nodes: grid, solar, battery, inverter, panels, breakers, loads. PDUs and their outlets are added automatically. Each node rolls up the nodes it feeds, per metric.

## Pages

| GUI page | |
| --- | --- |
| **Energy** | Solar, battery, grid and home tiles, gauges, self-sufficiency |
| **Nodes** | Add and edit nodes and their live sources. [Nodes](nodes.md) |
| **Groups** | Several nodes shown as one. [Groups](nodes.md#groups) |
| **Balance** | Which nodes make up Solar, Grid, Battery and Home |
| **Tags** | Tags for filters and exports. [Tags](nodes.md#tags) |
| **Flow**, **Roll-up**, **Hierarchy**, **Settings** | Diagrams and the roll-up. [Flow](flow.md) |
| **Trends**, **Node Trends**, **Node Data** | History. [Trends](trends.md) |
| **Circuit Finder**, **Breaker Panels** | Breaker panels. [Panels and circuits](panels.md) |
| **Floor Plans** | Rooms, items and wiring. [Floor plans](floor-plans.md) |

## Energy

**Dashboards › Energy**. Live or today's energy for Solar, Battery, Grid and Home. **Historical** in the header shows a [past time](../system/history.md#showing-the-past). Click a tile for that node's day.

![Energy page](../assets/screenshots/energy.webp)

A tile shows a gauge when the node has **Gauge max** set on [Nodes](nodes.md).

## Balance

**Energy Setup › Balance**. Which nodes are summed into each site total. Used by Energy, Overview, Trends, self-sufficiency and the Home Assistant Energy Dashboard.

![Energy balance page](../assets/screenshots/balance.webp)

| Total | Nodes | Direction |
| --- | --- | --- |
| Solar | PV totals, not the strings under them | out = production |
| Grid | Grid meters | out = import, in = export |
| Battery | Battery banks | out = discharge, in = charge |
| Home | Inverter load output or whole-house meter | Empty = solar + grid net + battery net |

- **Counts toward** on a node edits the same lists. A node counts toward one total.
- With every list empty, totals follow each node's **Kind**.

```yaml
EnergyFlow:
  Balance:
    Solar: [solar]
    Grid: [grid]
    Battery: [battery]
    Home: [inverter]
```

## How a node gets its value

In order:

1. A live source bound to the node, or its fixed **Value**.
2. The sum of the nodes it feeds.
3. Inferred: the one unmeasured path into a node with measured demand. Labelled **inferred**. Off with **Infer from a single supply path** on [Energy Settings](flow.md#energy-settings).

Otherwise the node shows **no data**, publishes nothing, and the API returns `null`. Several unmeasured feeders into one node all show **no data**. Set one to **Mode** `residual` to give it the remainder.

| Mode | Value |
| --- | --- |
| `auto` | Roll-up of what it feeds (default) |
| `static` | Fixed **Value** |
| `residual` | What its target still needs after measured feeders |
| `untracked` | Measured parent minus its measured children |
| `none` | Never inferred |

A live source always wins over the mode.

## Series and parallel

**Inputs wired in** in the [node editor](nodes.md#node-editor) sets how the nodes feeding a node combine.

![Node editor with Inputs wired in set to Series](../assets/screenshots/node-editor-wiring.webp)

| Metric | Series | Parallel |
| --- | --- | --- |
| Voltage | Sum | Highest input |
| Current | Highest input | Sum |
| Power, energy, cost | Sum | Sum |

- DC nodes only: PV, batteries, what feeds them, and plain nodes fed only by them, such as an MPPT.
- It applies to metrics the node has no reading of its own for.
- Every input must feed only this node. When some are not reporting, the rest are used and the node is marked partly reporting.
- Example, two PV strings on one MPPT: the panels of each string in series, the strings into the MPPT in parallel.
- Strings made on the Solar Array page, and nodes tagged `pv-string`, are in series.

On the [Map](flow.md#map):

![Two strings of eight panels in parallel on MPPT 1, one string on MPPT 2](../assets/screenshots/flow-map-wiring.webp)

```yaml
EnergyFlow:
  Nodes:
    - { Id: pv_b1, Label: B1, Kind: solar, InputWiring: series }
    - { Id: mppt_2, Label: MPPT_2, InputWiring: parallel }
```

## Related

- [Totals and counters](totals.md): daily vs lifetime energy, where totals are stored.
- [How data flows](../development/data-flow.md).
- [EnergyFlow settings reference](../reference/settings/energyflow.md).
