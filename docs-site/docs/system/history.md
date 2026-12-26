---
title: History
---

# History

Past readings for the Flow, Energy, Trends, Node Trends and Node Data pages.

Turn on with `History.Enabled: true` in the config file.

## GUI

**System › History**. **Test history backend** checks the selected provider.

![History settings page](../assets/screenshots/history.webp)

![Retention, one row per resolution](../assets/screenshots/history-retention.webp)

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

| Field | Setting | Default | Range |
| --- | --- | --- | --- |
| Raw retention (days) | `History.LocalRawKeepDays` | `7` | 1–3650 |
| Minutely retention (days) | `History.LocalMinuteKeepDays` | `90` | 1–3650 |
| Hourly retention (days) | `History.LocalHourKeepDays` | `730` | 1–36500 |
| Daily retention (days) | `History.LocalDayKeepDays` | `36500` | 1–36500 |
| Weekly retention (days) | `History.LocalWeekKeepDays` | `36500` | 1–36500 |
| Monthly retention (days) | `History.LocalMonthKeepDays` | `36500` | 1–36500 |
| Yearly retention (days) | `History.LocalYearKeepDays` | `36500` | 1–36500 |

Minute, hour and day tiers store the last reading in each bucket. A day begins at `EnergyFlow.Aggregation.PeriodStartHour` in `EnergyFlow.Aggregation.PeriodTimeZone`.

### Summaries

| Field | Setting | Default |
| --- | --- | --- |
| Weekly summaries | `History.LocalWeekSummaries` | on |
| Monthly summaries | `History.LocalMonthSummaries` | on |
| Yearly summaries | `History.LocalYearSummaries` | on |

- Off deletes the stored summaries of that length after the restart. Pages work the figures out from shorter summaries or readings, which takes longer.
- Weekly, monthly and yearly summaries are dropped a whole year at a time.
- The table shows series, files, records, size, oldest data and retention for each resolution. Records of raw to day count every slot, gaps included.
- **Rebuild summaries** works them out again from the readings still kept. The min, max, average and p90 of a day whose raw readings are gone are left as they are.
- API: `GET /api/history/stats`, `POST /api/history/rebuild`.

Week, month and year totals of the daily energy are stored for every node. Weeks run Sunday to Saturday. They are worked out again after each day ends, and after history is copied or a node is renamed.

Min, max, average, latest and p90 of every other reading, such as power and current, are stored per day, week, month and year, with the time of the min and max. Existing history is filled in from the finest tier still kept. Days older than the raw tier use one reading a minute, and days older than the minute tier one an hour, so a short peak on those days can be missed. A p90 over a week or month uses one reading a minute, and over a year one an hour.

About 1 GB a year for 200 series at a 10 second interval, with the defaults.

### Copy history

![Copy history](../assets/screenshots/history-copy.webp)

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

## Showing the past

**Historical** in the header sets the time every data page shows.

![Show a time in the past](../assets/screenshots/history-picker.webp)

| Choice | Shows |
| --- | --- |
| Periods | Today, yesterday, this or last week, this or last month, this year |
| Whole days | A number of days ending on a date |
| One moment | A day and time |

**◀** and **▶** step to the period before or after. **Back to live** returns to live readings.

![Flow showing the energy of last week](../assets/screenshots/history-week.webp)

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
