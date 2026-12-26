---
title: History
---

# History

Past readings for the Flow, Energy, Trends, Node Trends and Node Data pages.

Turn on with `History.Enabled: true` in the config file.

## GUI

**System › History**. **Test history backend** checks the selected provider.

![History settings page](../assets/screenshots/history.webp)

### Reading

| Field | Setting | Default | Notes |
| --- | --- | --- | --- |
| Provider | `History.Provider` | `local` | `local`, `prometheus`, `emoncms`, `homeassistant` |
| Value Fallback | `History.ValueFallback` | off | Use the latest stored value for a node with no live reading |
| Tolerance Seconds | `History.ToleranceSeconds` | `30` | Search window either side of the requested time. Range 1–600 |
| Prometheus URL | `History.PrometheusUrl` | | Prometheus server that scrapes the bridge, e.g. `http://prometheus:9090`. Provider `prometheus` |

Provider `emoncms` uses the [EmonCMS](../destinations/emoncms.md) URL and key. Provider `homeassistant` uses the [Home Assistant](../destinations/home-assistant.md#energy-dashboard) URL and token.

### Local storage

| Field | Setting | Default |
| --- | --- | --- |
| Keep a local copy of every reading | `History.LocalEnabled` | on |
| Local history directory | `History.LocalPath` | empty |

- `LocalEnabled` records whatever the provider is.
- Empty `LocalPath` uses `RPDU2MQTT_HISTORY_DIRECTORY`, else a directory beside the program.
- The page shows the directory in use, the oldest reading, the series count and the size.
- Put the directory on a persistent volume. The Helm chart does this by default (`history.persistence.enabled`, mounted at `/data/history`).

### Retention

One row per resolution, with its settings, what it holds, and buttons to clear or rebuild it.

| Resolution | Holds | Store | Keep (days) | Default | Range |
| --- | --- | --- | --- | --- | --- |
| Raw | every reading | always | `History.LocalRawKeepDays` | `7` | 1–3650 |
| Minute | last reading | always | `History.LocalMinuteKeepDays` | `90` | 1–3650 |
| Hour | last reading | always | `History.LocalHourKeepDays` | `730` | 1–36500 |
| Day | min, max, average, last, p90, energy total | always | `History.LocalDayKeepDays` | `36500` | 1–36500 |
| Week | same as day | `History.LocalWeekSummaries`, on | `History.LocalWeekKeepDays` | `36500` | 1–36500 |
| Month | same as day | `History.LocalMonthSummaries`, on | `History.LocalMonthKeepDays` | `36500` | 1–36500 |
| Year | same as day | `History.LocalYearSummaries`, on | `History.LocalYearKeepDays` | `36500` | 1–36500 |

- A day begins at `EnergyFlow.Aggregation.PeriodStartHour` in `EnergyFlow.Aggregation.PeriodTimeZone`.
- Turning a summary off deletes the stored ones after the restart. Pages work the figures out from shorter summaries or readings, which takes longer.
- Weekly, monthly and yearly summaries are dropped a whole year at a time.
- Records of raw to day count every slot, gaps included.

| Button | Does |
| --- | --- |
| Clear | Deletes everything stored at that resolution, after a warning. Day, week, month and year are then worked out again from what is left. |
| Rebuild, minute or hour | Fills in what is missing from the next finer resolution. Stored readings are not replaced. |
| Rebuild, day to year | Works the figures out again. Figures the remaining readings can no longer give in full are left as they are. |
| Rebuild all summaries | Day, week, month and year at once. |

Weeks, months and years are worked out from days. Where the days are gone, a year uses its stored months, or its whole weeks when there are no months. A p90 needs readings, so it is empty for those.

API: `GET /api/history/stats`, `POST /api/history/rebuild?set=<resolution>`, `POST /api/history/clear?set=<resolution>`.

Week, month and year totals of the daily energy are stored for every node. Weeks run Sunday to Saturday. They are worked out again after each day ends, and after history is copied or a node is renamed.

Min, max, average, latest and p90 of every other reading, such as power and current, are stored per day, week, month and year, with the time of the min and max. Existing history is filled in from the finest tier still kept. Days older than the raw tier use one reading a minute, and days older than the minute tier one an hour, so a short peak on those days can be missed. A p90 over a week or month uses one reading a minute, and over a year one an hour.

About 1 GB a year for 200 series at a 10 second interval, with the defaults.

### Copy history

Copies every node's history from one backend to another, in the background.

| Field | Values |
| --- | --- |
| From | `local`, `emoncms`, `prometheus`, `homeassistant` |
| To | `local`, `emoncms` |
| Days back | Empty = ten years |
| When both have a reading | Fill gaps only (default), or replace (`local` only) |

- EmonCMS is written only into feeds that already exist.
- Only the leader writes to `local`.
- API: `POST /api/history/copy?from=emoncms&to=local&days=45&conflicts=keep`; `GET` for progress.

## Stored metrics

Power, apparent power, energy, daily energy, current, voltage, frequency, power factor, state of charge, other percentages, temperature, battery charge and grid export, for every node that reports them.

## YAML

```yaml
History:
  Enabled: true
  Provider: local
  LocalEnabled: true
  LocalPath: ''
  LocalRawKeepDays: 7
  LocalMinuteKeepDays: 90
  LocalHourKeepDays: 730
  LocalDayKeepDays: 36500
  LocalWeekKeepDays: 36500
  LocalMonthKeepDays: 36500
  LocalYearKeepDays: 36500
  LocalWeekSummaries: true
  LocalMonthSummaries: true
  LocalYearSummaries: true
  ToleranceSeconds: 30
```

All settings: [History settings reference](../reference/settings/history.md).
