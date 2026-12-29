---
title: History
---

# History

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Recording readings, and where charts read past values from.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `History` | object |  | Recording readings, and where charts read past values from. |
| `History.Enabled` | bool | `false` | Turns on history: past moments on Flow and Energy, and the Trends, Node Trends and Node Data charts. |
| `History.Provider` | one of `local`, `prometheus`, `emoncms`, `homeassistant` | `local` | The database that dashboards, charts and searches read past values from. Switching does not move existing history. <br>`local`: This app's own recording. The only one with min, max, average and p90.<br>`prometheus`: Readings this app exported to Prometheus.<br>`emoncms`: Readings this app sent to EmonCMS feeds.<br>`homeassistant`: Home Assistant's recorder. Goes back only as far as the recorder keeps history. |
| `History.PrometheusUrl` | string |  | Address of the Prometheus server that scrapes this bridge, e.g. http://prometheus:9090. Not this bridge's own /metrics address. |
| `History.ValueFallback` | bool | `false` | For nodes this bridge has no live reading for, show the Provider's current value, checked once a minute. Leave off if this bridge also sends those readings there, or the last value repeats after a source stops. |
| `History.LocalEnabled` | bool | `true` | Save every reading to this bridge's own disk, so history works without another database. It keeps recording while Provider is set to something else. Turning it off keeps what is already saved but adds nothing new. |
| `History.LocalPath` | string |  | Folder the recording is saved in. Empty uses RPDU2MQTT_HISTORY_DIRECTORY, or a history folder beside the program. In a container this must be on a mounted volume, or all history is lost when the container is replaced. |
| `History.LocalRawKeepDays` | int | `7` | Days to keep every reading. Older than this, one reading a minute is left. Range 2–3650. |
| `History.LocalMinuteKeepDays` | int | `90` | Days to keep one reading a minute. Older than this, one reading an hour is left. Range 7–3650. |
| `History.LocalHourKeepDays` | int | `730` | Days to keep one reading an hour. Older than this, only daily figures are left. Range 31–36500. |
| `History.LocalDayKeepDays` | int | `36500` | Days to keep daily min, max, average, p90 and energy totals. Month and year charts are drawn from these. Range 62–36500. |
| `History.LocalWeekKeepDays` | int | `36500` | Days to keep weekly min, max, average, p90 and energy totals. Range 31–36500. |
| `History.LocalMonthKeepDays` | int | `36500` | Days to keep monthly min, max, average, p90 and energy totals. Range 366–36500. |
| `History.LocalYearKeepDays` | int | `36500` | Days to keep yearly min, max, average, p90 and energy totals. Range 731–36500. |
| `History.LocalHourReadings` | bool | `true` | Keep one reading an hour. Turning this off deletes them; anything older than the minute readings then has daily figures only. |
| `History.LocalDaySummaries` | bool | `true` | Keep daily min, max, average, p90 and energy totals. Turning this off deletes them; days older than the hourly readings are lost and long charts load more slowly. |
| `History.LocalWeekSummaries` | bool | `true` | Keep weekly totals ready-made. Turning this off deletes them; weekly charts are then added up from days each time. |
| `History.LocalMonthSummaries` | bool | `true` | Keep monthly totals ready-made. Turning this off deletes them; monthly charts are then added up from days each time. |
| `History.LocalYearSummaries` | bool | `true` | Keep yearly totals ready-made. Turning this off deletes them; yearly charts are then added up from months each time. |
| `History.ToleranceSeconds` | int | `30` | When you open a past moment, how many seconds away from it a stored reading may be. Raise it if past moments come up empty because readings are stored less often than this. Not used by prometheus. Range 1–600. |
