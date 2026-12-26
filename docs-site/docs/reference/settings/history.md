---
title: History
---

# History

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `History` | object |  |  |
| `History.ValueFallback` | bool | `false` | Use the latest stored value for a node that has no live reading. The value can be out of date. |
| `History.Enabled` | bool | `false` | Let the Flow and Energy pages show a past moment, read from Prometheus or EmonCMS. |
| `History.Provider` | one of `local`, `prometheus`, `emoncms`, `homeassistant` | `local` | Where dashboards, charts and searches load past readings from. This does not change where readings are recorded. local: the bridge's own recording. prometheus: a Prometheus server. emoncms: feeds in EmonCMS. homeassistant: Home Assistant's history. |
| `History.PrometheusUrl` | string |  | Prometheus base URL to query, e.g. http://prometheus:9090 . This is the server that scrapes this bridge, not the /metrics endpoint it exposes. |
| `History.LocalEnabled` | bool | `true` | Record every reading to the local history directory. This works alongside any Provider. When off, nothing new is recorded and the Retention section is not available. |
| `History.LocalPath` | string |  | Directory the local recording is written to. When empty, RPDU2MQTT_HISTORY_DIRECTORY is used, or a folder beside the program if that is not set. In a container, use a mounted volume so history survives a restart. |
| `History.LocalRawKeepDays` | int | `7` | How many days of readings are kept at the rate they arrive. Older ones are still there a minute at a time. Range 2–3650. |
| `History.LocalMinuteKeepDays` | int | `90` | How many days are kept a minute at a time. Range 7–3650. |
| `History.LocalHourKeepDays` | int | `730` | How many days are kept an hour at a time. Two years of hourly readings for two hundred series is about 3 MB. Range 31–36500. |
| `History.LocalDayKeepDays` | int | `36500` | How many days are kept a day at a time — the resolution a month or a year of history is drawn from. A century of them for two hundred series is about 60 MB, so there is little reason to drop any. Range 62–36500. |
| `History.LocalWeekKeepDays` | int | `36500` | How many days weekly summaries are kept. Range 31–36500. |
| `History.LocalMonthKeepDays` | int | `36500` | How many days monthly summaries are kept. Range 366–36500. |
| `History.LocalYearKeepDays` | int | `36500` | How many days yearly summaries are kept. Range 731–36500. |
| `History.LocalHourReadings` | bool | `true` | Store a reading an hour. Off deletes them, and with them any detail older than the minute readings. |
| `History.LocalDaySummaries` | bool | `true` | Store daily figures. Off deletes them; pages work days out from the readings still kept, so older days are lost. |
| `History.LocalWeekSummaries` | bool | `true` | Store weekly summaries. Off deletes them; pages work them out from days instead. |
| `History.LocalMonthSummaries` | bool | `true` | Store monthly summaries. Off deletes them; pages work them out from days instead. |
| `History.LocalYearSummaries` | bool | `true` | Store yearly summaries. Off deletes them; pages work them out from shorter summaries instead. |
| `History.ToleranceSeconds` | int | `30` | How far either side of the requested moment to look for a sample, in seconds. A scrape or feed interval longer than this returns nothing rather than a value from a different time. Range 1–600. |
