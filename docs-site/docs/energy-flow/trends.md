---
title: Trends and node data
---

# Trends and node data

History is read from the backend set in [History](../system/history.md).

## Trends

**Energy Flow › Trends**. Site totals from the [Balance](index.md#balance): grid import and export, solar, battery, home, self-sufficiency, net self-production, source and use pies, and a table.

![Trends page](../assets/screenshots/trends.webp)

| Control | Options |
| --- | --- |
| Period | Today, Yesterday, This week, This month, This year, Last hour, Last 6 hours, Last 24 hours |
| Show | Today so far through last 5 years |
| Every | auto, 1 min to 12 hours, per day, per week (Sunday to Saturday), per month, per year. Auto uses weeks past 120 days and months past two years |
| Of | power (W), energy (kWh), cost ($). With the `local` history provider, also every other recorded measurement: current, voltage, apparent power, frequency, power factor, temperature, state of charge |
| Use | latest (default), average, min, max, p90 of each interval. Energy and cost are totals; picking another charts the power instead. Needs the `local` history provider |
| As | bars, lines, areas |
| Log scale | Logarithmic value axis. Series are not stacked. The percentage chart stays linear. |

Min, max, p90, current, voltage and temperature are drawn one line per node, as they do not add up.

A day with no reading is empty, not zero, and is left out of totals.

## Node Trends

**Energy Flow › Node Trends**. Any set of nodes over time.

![Node Trends page](../assets/screenshots/node-trends.webp)

- Filter by **Kinds** and **Tags**, or **Choose nodes**.
- **use** picks latest, average, min, max or p90. Min, max, p90, voltage and temperature are not stacked.
- With a reading such as power, the table gives each node's peak, low, average, p90 and latest over the window shown.
- **stacked** stacks the series. **overlay** adds a second series.
- **log scale** uses a logarithmic value axis. Series are not stacked.
- The timeline above the chart zooms: drag across it, double-click, or pick **1 h**, **6 h**, **1 day**, **7 days**.

## Node Data

**Energy Flow › Node Data**. Every bound reading: node, metric, value, last update.

![Node Data page](../assets/screenshots/node-data.webp)

- **Problems only** shows stale and failing bindings.
- **Point in time** shows readings at a past moment.
- Filter by text, tag and metric.
