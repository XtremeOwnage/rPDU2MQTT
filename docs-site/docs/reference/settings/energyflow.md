---
title: Energy Flow
---

# Energy Flow

Generated from `rPDU2MQTT --emit-schema`. Keys are case-insensitive. `[]` marks a list item and `<name>` a map key of your choosing. A blank default means none is declared.

Panels, breakers, inverters and other nodes, and what feeds what.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `EnergyFlow` | object |  | Panels, breakers, inverters and other nodes, and what feeds what. |
| `EnergyFlow.Aggregation` | object |  | Work out kWh for nodes that report only watts, and keep daily totals. |
| `EnergyFlow.Aggregation.Enabled` | bool | `false` | Work out kWh from watts for nodes with no energy reading of their own. A node with a real energy reading keeps using it. |
| `EnergyFlow.Aggregation.SampleIntervalSeconds` | int | `10` | Seconds between power samples, and between readings saved to local history. Shorter is more accurate for loads that switch on and off quickly. |
| `EnergyFlow.Aggregation.MaxGapSeconds` | int | `60` | If power readings stop for longer than this many seconds, no kWh is counted for the gap. |
| `EnergyFlow.Aggregation.TrackPeriods` | bool | `true` | Keep a daily kWh total for every node and outlet, all starting at the same time of day. Lifetime totals are kept separately. |
| `EnergyFlow.Aggregation.PeriodTimeZone` | one of 419 values, e.g. `Africa/Abidjan`, `Africa/Accra`, `Africa/Addis_Ababa` |  | Time zone that decides when a day starts, e.g. "America/Chicago". Blank uses the server's, which is usually UTC in a container. |
| `EnergyFlow.Aggregation.PeriodStartHour` | int | `0` | Hour a new day starts, in the time zone above. 0 is midnight. Range 0–23. |
| `EnergyFlow.Nodes` | list |  | Custom upstream flow nodes (breakers, transfer-switch outputs, Total, ...), keyed by a stable ID. |
| `EnergyFlow.Nodes[].Id` | string |  | Stable unique ID used to wire parents/children. |
| `EnergyFlow.Nodes[].Label` | string |  | Human-readable label shown in the flow diagram. |
| `EnergyFlow.Nodes[].Description` | string |  | Your own notes. Shown in the editor and when you hover over the node on a diagram. |
| `EnergyFlow.Nodes[].Kind` | one of `node`, `panel`, `breaker`, `inverter`, `battery`, `solar`, `grid`, `load` | `node` | What this node represents. Sets its colour and the measurements the editor offers. <br>`node`: No special role. Offers every measurement.<br>`panel`: Feeds breakers. Can show the power its breakers do not account for.<br>`breaker`: A circuit that feeds other nodes.<br>`inverter`: Takes in solar, battery and grid. Can show the power its outputs do not account for.<br>`battery`: Offers charge and discharge, state of charge and storage size. Counts as battery in the totals unless Balance is set.<br>`solar`: Counts as solar in the totals unless Balance is set.<br>`grid`: Offers import and export. Counts as grid in the totals unless Balance is set.<br>`load`: Where power is used. It feeds nothing, and counts as home use unless Balance is set. |
| `EnergyFlow.Nodes[].Value` | double |  | Optional fixed value for a leaf node. Used only when no live source has reported for it. |
| `EnergyFlow.Nodes[].Max` | double |  | Top of this node's gauge, in watts for power, e.g. a solar array's peak output. Blank shows the reading without a gauge. |
| `EnergyFlow.Nodes[].Tags` | list |  | Labels to filter pages and exports by, e.g. 'critical', 'rack-1', 'upstairs'. |
| `EnergyFlow.Nodes[].Circuit` | string |  | The circuit this node is plugged into, as the panel ID and breaker number: 'main_panel/B06'. A circuit then shows it among its metered devices and reports what is left unmetered. |
| `EnergyFlow.Nodes[].Hidden` | bool | `false` | Left off the flow diagrams. Still listed and editable. |
| `EnergyFlow.Nodes[].CreateUntracked` | bool |  | Add an Untracked node beneath this one, for what it measures beyond its children. Left blank, it is turned on for panels, inverters and the grid when the config loads. |
| `EnergyFlow.Nodes[].EmonCmsTag` | string |  | EmonCMS tag this node's feeds are filed under. Blank uses EmonCMS.Feeds.Tag. Placeholders: {node}, {label}, {kind}. |
| `EnergyFlow.Nodes[].EmonCmsVirtualTag` | string |  | EmonCMS tag this node's virtual feeds are filed under. Blank uses EmonCMS.Feeds.Virtual.Tag. Placeholders: {node}, {label}, {kind}. |
| `EnergyFlow.Nodes[].Ext` | map |  | Settings plugins keep on this node, keyed by plugin ID. Kept as they are while the plugin is not loaded. |
| `EnergyFlow.Nodes[].StorageKwh` | double |  | For a battery node: usable storage capacity in kWh (display metadata; optional). |
| `EnergyFlow.Nodes[].Mode` | one of `none`, `auto`, `static`, `residual`, `untracked` | `auto` | What to show when this node has no reading of its own. A live reading is always used first. <br>`none`: No data unless it has its own reading or children.<br>`auto`: The sum of its children. If it is the only feeder of a node, what that node uses. With several unmeasured feeders, set one to Residual.<br>`static`: A number you enter. Use it for a constant load you cannot measure.<br>`residual`: What the node it feeds still needs after its other feeders. Use it for the one feeder you cannot measure.<br>`untracked`: What its measured parent uses beyond the parent's other children. Empty if the parent has no reading. |
| `EnergyFlow.Nodes[].InputWiring` | one of `series`, `parallel` |  | For solar, battery and MPPT nodes: how the nodes feeding it are wired. Used only for values this node does not measure itself. <br>`series`: Volts add, amps are shared. For panels in one string.<br>`parallel`: Amps add, volts are shared. For strings joined at a combiner. |
| `EnergyFlow.Nodes[].Sources` | list |  | Live value bindings for this node, one per metric. Each binds a metric to an external source (Type 'mqtt' today). Supersedes Value. |
| `EnergyFlow.Nodes[].Sources[].Type` | one of `mqtt`, `modbus`, `emoncms`, `homeassistant`, `derived` | `mqtt` | Where this value comes from. <br>`mqtt`: Reads a topic on the broker. Updates when the device sends.<br>`modbus`: Reads a register from a connection on the Modbus page.<br>`emoncms`: Reads the current value of an EmonCMS feed.<br>`homeassistant`: Reads the state of a Home Assistant entity.<br>`derived`: Works it out from this node's other readings, such as current from power and voltage. |
| `EnergyFlow.Nodes[].Sources[].Metric` | one of `realpower`, `apparentpower`, `energy`, `current`, `current_l1`, `current_l2`, `voltage`, `frequency`, `powerfactor`, `soc`, `percent`, `temperature` | `realpower` | What this source measures. Power, energy and current are added up through parent nodes. Voltage, frequency, power factor, charge and temperature are shown on this node only. <br>`realpower`: The power in use now, in watts.<br>`apparentpower`: Volts times amps, in VA. At or above the real power.<br>`energy`: The total used or produced so far, in kWh.<br>`current`: In amps. For a 240 V circuit measured per leg, use Current L1 and L2.<br>`current_l1`: Amps on leg 1 of a split-phase circuit.<br>`current_l2`: Amps on leg 2 of a split-phase circuit.<br>`voltage`: In volts. Shown on this node only.<br>`frequency`: In hertz. Shown on this node only.<br>`powerfactor`: Real power divided by apparent power, up to 1.<br>`soc`: How full a battery is, in percent.<br>`percent`: Any other percentage, such as humidity.<br>`temperature`: In °C or K. Convert °F before sending it. |
| `EnergyFlow.Nodes[].Sources[].Accumulation` | one of `lifetime`, `period` | `lifetime` | For energy only. Whether the device resets the total every day. <br>`lifetime`: A total that only goes up. If the device resets it every day, energy stops publishing after midnight.<br>`period`: A total the device resets every day. If it never resets, its whole total shows as today's. |
| `EnergyFlow.Nodes[].Sources[].Direction` | one of `out`, `in`, `split` | `out` | Which way the energy in this reading flows. Only used for power, current and energy. <br>`out`: Battery discharge, grid import or solar production.<br>`in`: Battery charge or grid export.<br>`split`: One reading for both: positive counts as out, negative as in. |
| `EnergyFlow.Nodes[].Sources[].Unit` | string |  | Unit the source sends, e.g. kW, Wh or mV, so it can be converted. Blank means it already sends W, kWh, V or A. |
| `EnergyFlow.Nodes[].Sources[].Topic` | string |  | For Type 'mqtt': the topic carrying this value, e.g. 'solar_assistant/inverter_1/pv_power/state'. Subscribed on the configured broker. |
| `EnergyFlow.Nodes[].Sources[].JsonField` | string |  | For JSON payloads, the field to read (dotted for nesting, e.g. 'battery.power'). Blank = the whole payload is the number. |
| `EnergyFlow.Nodes[].Sources[].Scale` | double | `1` | Multiply the received value by this, e.g. -1 to swap import and export. |
| `EnergyFlow.Nodes[].Sources[].StaleAfterSeconds` | int | `900` | Show no data once the last value is this many seconds old. 0 keeps showing the last value forever. Range 0–86400. |
| `EnergyFlow.Nodes[].Sources[].Connection` | string |  | For Type 'modbus': the ID of the Modbus connection (from the Modbus section) to read from. |
| `EnergyFlow.Nodes[].Sources[].Register` | int |  | For Type 'modbus': the register address to read (0-based). |
| `EnergyFlow.Nodes[].Sources[].RegisterType` | one of `holding`, `input` | `holding` | For Type 'modbus': which register bank to read. The device's manual says which. <br>`holding`: Function 3. If reads fail or return zeros, try Input.<br>`input`: Function 4. Often used for live measurements. |
| `EnergyFlow.Nodes[].Sources[].DataType` | one of `uint16`, `int16`, `uint32`, `int32`, `float32` | `uint16` | For Type 'modbus': how the device stores the number. <br>`uint16`: One register, 0 to 65,535.<br>`int16`: One register, -32,768 to 32,767. Use it when a small negative value shows as about 65,000.<br>`uint32`: Two registers, whole numbers from 0. Common for energy totals.<br>`int32`: Two registers, whole numbers that can be negative.<br>`float32`: Two registers, decimal numbers. |
| `EnergyFlow.Nodes[].Sources[].WordOrder` | one of `big`, `little` | `big` | For Type 'modbus': the order of the two registers in a 32-bit value. <br>`big`: High word first (ABCD).<br>`little`: Low word first (CDAB). Try it when a 32-bit value is far too large. |
| `EnergyFlow.Nodes[].Sources[].Feed` | string |  | For Type 'emoncms': the feed to read — its numeric ID (e.g. 945), or its name (e.g. '1_power'). Qualify a name with its tag as 'tag/name' when the same name exists under several tags. |
| `EnergyFlow.Nodes[].Sources[].Settings` | map |  | Extra settings for a plugin-supplied source type. The built-in mqtt and modbus types use the fields above instead. |
| `EnergyFlow.Nodes[].Mqtt` | list |  | Deprecated: use Sources. Legacy MQTT bindings (implicitly Type 'mqtt'); still honored for back-compat. |
| `EnergyFlow.Nodes[].Mqtt[].Type` | one of `mqtt`, `modbus`, `emoncms`, `homeassistant`, `derived` | `mqtt` | Where this value comes from. <br>`mqtt`: Reads a topic on the broker. Updates when the device sends.<br>`modbus`: Reads a register from a connection on the Modbus page.<br>`emoncms`: Reads the current value of an EmonCMS feed.<br>`homeassistant`: Reads the state of a Home Assistant entity.<br>`derived`: Works it out from this node's other readings, such as current from power and voltage. |
| `EnergyFlow.Nodes[].Mqtt[].Metric` | one of `realpower`, `apparentpower`, `energy`, `current`, `current_l1`, `current_l2`, `voltage`, `frequency`, `powerfactor`, `soc`, `percent`, `temperature` | `realpower` | What this source measures. Power, energy and current are added up through parent nodes. Voltage, frequency, power factor, charge and temperature are shown on this node only. <br>`realpower`: The power in use now, in watts.<br>`apparentpower`: Volts times amps, in VA. At or above the real power.<br>`energy`: The total used or produced so far, in kWh.<br>`current`: In amps. For a 240 V circuit measured per leg, use Current L1 and L2.<br>`current_l1`: Amps on leg 1 of a split-phase circuit.<br>`current_l2`: Amps on leg 2 of a split-phase circuit.<br>`voltage`: In volts. Shown on this node only.<br>`frequency`: In hertz. Shown on this node only.<br>`powerfactor`: Real power divided by apparent power, up to 1.<br>`soc`: How full a battery is, in percent.<br>`percent`: Any other percentage, such as humidity.<br>`temperature`: In °C or K. Convert °F before sending it. |
| `EnergyFlow.Nodes[].Mqtt[].Accumulation` | one of `lifetime`, `period` | `lifetime` | For energy only. Whether the device resets the total every day. <br>`lifetime`: A total that only goes up. If the device resets it every day, energy stops publishing after midnight.<br>`period`: A total the device resets every day. If it never resets, its whole total shows as today's. |
| `EnergyFlow.Nodes[].Mqtt[].Direction` | one of `out`, `in`, `split` | `out` | Which way the energy in this reading flows. Only used for power, current and energy. <br>`out`: Battery discharge, grid import or solar production.<br>`in`: Battery charge or grid export.<br>`split`: One reading for both: positive counts as out, negative as in. |
| `EnergyFlow.Nodes[].Mqtt[].Unit` | string |  | Unit the source sends, e.g. kW, Wh or mV, so it can be converted. Blank means it already sends W, kWh, V or A. |
| `EnergyFlow.Nodes[].Mqtt[].Topic` | string |  | For Type 'mqtt': the topic carrying this value, e.g. 'solar_assistant/inverter_1/pv_power/state'. Subscribed on the configured broker. |
| `EnergyFlow.Nodes[].Mqtt[].JsonField` | string |  | For JSON payloads, the field to read (dotted for nesting, e.g. 'battery.power'). Blank = the whole payload is the number. |
| `EnergyFlow.Nodes[].Mqtt[].Scale` | double | `1` | Multiply the received value by this, e.g. -1 to swap import and export. |
| `EnergyFlow.Nodes[].Mqtt[].StaleAfterSeconds` | int | `900` | Show no data once the last value is this many seconds old. 0 keeps showing the last value forever. Range 0–86400. |
| `EnergyFlow.Nodes[].Mqtt[].Connection` | string |  | For Type 'modbus': the ID of the Modbus connection (from the Modbus section) to read from. |
| `EnergyFlow.Nodes[].Mqtt[].Register` | int |  | For Type 'modbus': the register address to read (0-based). |
| `EnergyFlow.Nodes[].Mqtt[].RegisterType` | one of `holding`, `input` | `holding` | For Type 'modbus': which register bank to read. The device's manual says which. <br>`holding`: Function 3. If reads fail or return zeros, try Input.<br>`input`: Function 4. Often used for live measurements. |
| `EnergyFlow.Nodes[].Mqtt[].DataType` | one of `uint16`, `int16`, `uint32`, `int32`, `float32` | `uint16` | For Type 'modbus': how the device stores the number. <br>`uint16`: One register, 0 to 65,535.<br>`int16`: One register, -32,768 to 32,767. Use it when a small negative value shows as about 65,000.<br>`uint32`: Two registers, whole numbers from 0. Common for energy totals.<br>`int32`: Two registers, whole numbers that can be negative.<br>`float32`: Two registers, decimal numbers. |
| `EnergyFlow.Nodes[].Mqtt[].WordOrder` | one of `big`, `little` | `big` | For Type 'modbus': the order of the two registers in a 32-bit value. <br>`big`: High word first (ABCD).<br>`little`: Low word first (CDAB). Try it when a 32-bit value is far too large. |
| `EnergyFlow.Nodes[].Mqtt[].Feed` | string |  | For Type 'emoncms': the feed to read — its numeric ID (e.g. 945), or its name (e.g. '1_power'). Qualify a name with its tag as 'tag/name' when the same name exists under several tags. |
| `EnergyFlow.Nodes[].Mqtt[].Settings` | map |  | Extra settings for a plugin-supplied source type. The built-in mqtt and modbus types use the fields above instead. |
| `EnergyFlow.Links` | list |  | Directed energy-flow links (From feeds To). Allows multiple feeders per node and producer inputs. |
| `EnergyFlow.Links[].From` | string |  | Source node ID — energy flows out of here. |
| `EnergyFlow.Links[].To` | string |  | Target node ID — energy flows into here. |
| `EnergyFlow.AutoTags` | list |  | Tags for PDUs and outlets, which are not in the node list. Matched by node ID, e.g. 'outlet:rack_pdu_1:*'. |
| `EnergyFlow.AutoTags[].Match` | string |  | Which nodes to tag, with '*' for anything. 'outlet:rack_pdu_1:*' is every outlet on that PDU, 'pdu:*' is every PDU. |
| `EnergyFlow.AutoTags[].Tags` | list |  | Tags to add to every matching node. |
| `EnergyFlow.Tags` | list |  | Tags with a description. Optional: a tag typed on a node works without being listed here. |
| `EnergyFlow.Tags[].Name` | string |  | The tag, exactly as typed on nodes and filters. |
| `EnergyFlow.Tags[].Description` | string |  | What the tag is for. Shown in tag lists. |
| `EnergyFlow.Groups` | list |  | Named groups of nodes shown as one collapsible node on the flow graphs (e.g. three MPPTs as one 'Incoming PV'). Members keep their own links/exports; the group also exports its summed total. |
| `EnergyFlow.Groups[].Id` | string |  | Stable unique ID for the group (used in the group's exported topic/metric). |
| `EnergyFlow.Groups[].Label` | string |  | Human-readable label shown on the flow diagram when the group is collapsed. |
| `EnergyFlow.Groups[].Kind` | one of `node`, `panel`, `breaker`, `inverter`, `battery`, `solar`, `grid`, `load` | `node` | What the group represents. Sets its colour and icon on the diagram. <br>`node`: No special role. Offers every measurement.<br>`panel`: Feeds breakers. Can show the power its breakers do not account for.<br>`breaker`: A circuit that feeds other nodes.<br>`inverter`: Takes in solar, battery and grid. Can show the power its outputs do not account for.<br>`battery`: Offers charge and discharge, state of charge and storage size. Counts as battery in the totals unless Balance is set.<br>`solar`: Counts as solar in the totals unless Balance is set.<br>`grid`: Offers import and export. Counts as grid in the totals unless Balance is set.<br>`load`: Where power is used. It feeds nothing, and counts as home use unless Balance is set. |
| `EnergyFlow.Groups[].Members` | list |  | The IDs of the member nodes this group aggregates. |
| `EnergyFlow.Groups[].Parent` | string |  | ID of the group this group is nested in. It shows only while that group is expanded. |
| `EnergyFlow.Groups[].Expand` | one of `replace`, `parents`, `children` | `replace` | How the group draws when expanded. <br>`replace`: The members take the group's place.<br>`parents`: The group stays, with its members drawn feeding it.<br>`children`: The group stays, with its members drawn as what it feeds. |
| `EnergyFlow.Groups[].ExpandChildren` | bool | `false` | Expanding this group also expands every group nested in it. |
| `EnergyFlow.Balance` | object |  | Which nodes make up the site's Solar, Grid, Battery and Home totals on the energy pages, Trends and the Home Assistant Energy Dashboard. Each list is summed. Leave every list empty to total nodes by their kind instead. |
| `EnergyFlow.Balance.Solar` | list |  | Nodes that are your solar production. Pick the total or the strings, not both, or it is counted twice. |
| `EnergyFlow.Balance.Grid` | list |  | The grid meter. Out is import, in is export. |
| `EnergyFlow.Balance.Battery` | list |  | The battery meters. Out is discharge, in is charge. |
| `EnergyFlow.Balance.Home` | list |  | What the home uses, e.g. a whole-house meter or an inverter's load output. Empty works it out from solar, grid and battery. |
| `EnergyFlow.Panels` | list |  | Your electrical panels and their breakers. |
| `EnergyFlow.Panels[].Id` | string |  | Stable unique ID for this panel, used to refer to it from elsewhere. For example 'main_panel'. |
| `EnergyFlow.Panels[].Name` | string |  | Human-readable name shown on the panel schedule. For example 'Main Panel'. |
| `EnergyFlow.Panels[].Slots` | int | `42` | How many breaker positions the panel has, counting both columns. A 42-space panel has 42. Odd numbers fill the left column; even numbers the right, as they are stamped in the panel. Range 2–200. |
| `EnergyFlow.Panels[].Node` | string |  | The energy-flow node that is this panel. Its reading is the power coming into the panel, and a circuit mapped to one of these breakers is placed beneath it. |
| `EnergyFlow.Panels[].Breakers` | list |  | The breakers in this panel's slots. |
| `EnergyFlow.Panels[].Breakers[].Slot` | int |  | Which slot the breaker is in, numbered as the panel is: odd down the left column, even down the right. Range 1–200. |
| `EnergyFlow.Panels[].Breakers[].Number` | string |  | The breaker number as written in the directory. Usually the slot number; a tandem half is written like '26.1'. |
| `EnergyFlow.Panels[].Breakers[].Poles` | int | `1` | 1 for a single-pole breaker, 2 for a double-pole. A double-pole also occupies the next slot in the same column (slot + 2). Range 1–2. |
| `EnergyFlow.Panels[].Breakers[].Half` | int |  | For a tandem breaker, which half of the slot this is: 1 for the upper, 2 for the lower. Leave blank when the breaker has the whole slot. Range 1–2. |
| `EnergyFlow.Panels[].Breakers[].Amps` | int |  | The breaker's rating in amps, as stamped on its handle. Range 1–1000. |
| `EnergyFlow.Panels[].Breakers[].Wire` | string |  | The label on the wire leaving this breaker, for example 'W11'. What the wire carries is mapped separately. |
| `EnergyFlow.Panels[].Breakers[].Description` | string |  | What this breaker feeds, e.g. 'Lights, Garage, Kitchen'. |
| `EnergyFlow.Panels[].Breakers[].Gauge` | string |  | Wire size as printed on the cable, e.g. '12 AWG THWN'. Limits the circuit's load on the Flow map. |
| `EnergyFlow.Panels[].Breakers[].Conductor` | one of `copper`, `aluminium` |  | What the wire is made of. For your records only. <br>`copper`: Carries more current than aluminium at the same size.<br>`aluminium`: Needs a larger size than copper for the same current. |
| `EnergyFlow.Panels[].Breakers[].Tags` | list |  | Tags for this breaker's node on the energy flow. |
| `EnergyFlow.Panels[].Breakers[].Node` | string |  | The energy-flow node that is this circuit. Blank uses the channel measuring it, when a single channel does. |
| `EnergyFlow.Panels[].Breakers[].State` | one of `identified`, `unknown`, `unused` | `unknown` | Whether you know what this breaker feeds. <br>`identified`: You know what this breaker feeds.<br>`unknown`: Nobody has checked what it feeds. Shown as ???? on the panel.<br>`unused`: An empty slot, or a breaker that feeds nothing. |
| `EnergyFlow.Panels[].Breakers[].Ext` | map |  | Settings plugins keep on this breaker, keyed by plugin ID. Kept as they are while the plugin is not loaded. |
| `EnergyFlow.Panels[].Ext` | map |  | Settings plugins keep on this panel, keyed by plugin ID. Kept as they are while the plugin is not loaded. |
| `EnergyFlow.CircuitAlerts` | object |  | Alert when a circuit carries too much of its rating: the lower of its breaker and its wire. |
| `EnergyFlow.CircuitAlerts.Enabled` | bool | `true` | Show an alert on Overview, Status and kiosk headers while a circuit is at or over the percent below. |
| `EnergyFlow.CircuitAlerts.Percent` | int | `100` | Percent of the circuit's rating that raises the alert. Range 1–200. |
| `EnergyFlow.Clamps` | list |  | CT clamps: which breaker's wire each one is on, the monitor channel it is plugged into, its rating, and whether it is on backwards. |
| `EnergyFlow.Clamps[].Label` | string |  | The label written on the clamp, if it has one. Used to refer to this clamp from elsewhere. |
| `EnergyFlow.Clamps[].Amps` | int |  | The clamp's rating in amps, as printed on it. For example 50 or 100. Range 1–1000. |
| `EnergyFlow.Clamps[].Panel` | string |  | The ID of the panel holding the breaker this clamp measures. |
| `EnergyFlow.Clamps[].Breaker` | string |  | The breaker number this clamp measures, as written in the directory. A tandem half is written like '26.1'. |
| `EnergyFlow.Clamps[].Leg` | int | `1` | Which leg of the breaker this clamp is on: 1 for a single-pole breaker, 1 or 2 for the two poles of a double-pole. Both legs need a clamp before the breaker's power is known. Range 1–2. |
| `EnergyFlow.Clamps[].Wire` | string |  | The label on the wire this clamp sits on, for example 'W11'. Blank means the breaker's own wire. |
| `EnergyFlow.Clamps[].Channel` | string |  | The monitor channel this clamp is plugged into, given as the node ID the bridge already reads — for example 'n30_1_5'. |
| `EnergyFlow.Clamps[].Whole` | bool | `false` | Tick if this one clamp covers both legs of a 240 V breaker. Otherwise a double-pole breaker shows no power until both legs have a clamp. |
| `EnergyFlow.Clamps[].Reversed` | bool | `false` | Tick if the clamp is on backwards and reads negative. The sign is flipped. |
| `EnergyFlow.Parents` | map |  | Legacy single-feeder map (child ID -> parent ID). Prefer Links; still honored for back-compat. |
| `EnergyFlow.InferFromConservation` | bool | `true` | When a node has no reading and is the only thing feeding another, show what it must be supplying, labelled 'inferred'. Off shows 'no data'. |
| `EnergyFlow.MqttExport` | bool | `false` | Publish every node's value to MQTT on each poll. |
| `EnergyFlow.MqttExportTags` | object |  | Choose which nodes are published to MQTT by their tags. Empty publishes every node. |
| `EnergyFlow.MqttExportTags.Include` | list |  | Send only nodes with at least one of these tags. Empty sends every node. |
| `EnergyFlow.MqttExportTags.Exclude` | list |  | Never send nodes with any of these tags, even if Include matches. |
| `EnergyFlow.MqttTopicTemplate` | string | `{parent}/energyflow/{id}` | Template for each tier's MQTT topic. Placeholders: {parent} (MQTT parent topic), {id}, {label}, {kind}, {metric}, {units}. e.g. '{parent}/energyflow/{id}'. |
