using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Runtime.Serialization;

namespace rPDU2MQTT.Models.Config;

public enum MqttScheme
{
    [EnumMember(Value = "mqtt"), Display(Name = "MQTT")]
    [Description("Unencrypted. Default port 1883.")]
    MQTT,

    [EnumMember(Value = "mqtts"), Display(Name = "MQTTS")]
    [Description("Encrypted with TLS. Default port 8883.")]
    MQTTS,

    [EnumMember(Value = "ws"), Display(Name = "WebSocket")]
    [Description("Unencrypted, over WebSocket. Use it when only the broker's WebSocket port is reachable.")]
    WS,

    [EnumMember(Value = "wss"), Display(Name = "WebSocket with TLS")]
    [Description("Encrypted, over WebSocket.")]
    WSS,
}

public enum HttpScheme
{
    [EnumMember(Value = "http"), Display(Name = "HTTP")]
    [Description("Unencrypted. The username and password are readable on the network.")]
    HTTP,

    [EnumMember(Value = "https"), Display(Name = "HTTPS")]
    [Description("Encrypted. For a self-signed certificate, turn off Validate Certificate.")]
    HTTPS,
}

public enum PrometheusLabel
{
    [EnumMember(Value = "device"), Display(Name = "Device")]
    [Description("The device's ID.")]
    Device,

    [EnumMember(Value = "device_name"), Display(Name = "Device name")]
    [Description("The device's display name, or its ID when it has none.")]
    DeviceName,

    [EnumMember(Value = "source"), Display(Name = "Source")]
    [Description("The ID of the outlet or entity the reading is from.")]
    Source,

    [EnumMember(Value = "name"), Display(Name = "Name")]
    [Description("The outlet or entity's display name.")]
    Name,

    [EnumMember(Value = "number"), Display(Name = "Number")]
    [Description("The outlet number. Empty for anything else.")]
    Number,

    [EnumMember(Value = "type"), Display(Name = "Type")]
    [Description("The measurement's ID, such as realpower.")]
    Type,

    [EnumMember(Value = "type_name"), Display(Name = "Type name")]
    [Description("The measurement in words, such as Real Power.")]
    TypeName,

    [EnumMember(Value = "units"), Display(Name = "Units")]
    [Description("The unit, such as W or kWh.")]
    Units,

    [EnumMember(Value = "instance"), Display(Name = "Instance")]
    [Description("The key of the PDU in this configuration. Tells apart two PDUs with the same names.")]
    Instance,

    [EnumMember(Value = "hierarchy"), Display(Name = "Hierarchy")]
    [Description("The energy flow node feeding it. Changing the flow changes the series.")]
    Hierarchy,
}

public enum HistoryProvider
{
    [EnumMember(Value = "local"), Display(Name = "Local")]
    [Description("This app's own recording. The only one with min, max, average and p90.")]
    Local,

    [EnumMember(Value = "prometheus"), Display(Name = "Prometheus")]
    [Description("Readings this app exported to Prometheus.")]
    Prometheus,

    [EnumMember(Value = "emoncms"), Display(Name = "EmonCMS")]
    [Description("Readings this app sent to EmonCMS feeds.")]
    EmonCMS,

    [EnumMember(Value = "homeassistant"), Display(Name = "Home Assistant")]
    [Description("Home Assistant's recorder. Goes back only as far as the recorder keeps history.")]
    HomeAssistant,
}

public enum DistanceUnit
{
    [EnumMember(Value = "auto"), Display(Name = "Auto")]
    [Description("Follows the browser's language.")]
    Auto,

    [EnumMember(Value = "imperial"), Display(Name = "Imperial")]
    [Description("Feet and inches.")]
    Imperial,

    [EnumMember(Value = "metric"), Display(Name = "Metric")]
    [Description("Metres and centimetres.")]
    Metric,
}

public enum TemperatureUnit
{
    [EnumMember(Value = "auto"), Display(Name = "Auto")]
    [Description("Follows the browser's language.")]
    Auto,

    [EnumMember(Value = "celsius"), Display(Name = "Celsius")]
    [Description("Shows °C.")]
    Celsius,

    [EnumMember(Value = "fahrenheit"), Display(Name = "Fahrenheit")]
    [Description("Shows °F.")]
    Fahrenheit,
}

public enum NodeKind
{
    [EnumMember(Value = "node"), Display(Name = "Virtual node")]
    [Description("No special role. Offers every measurement.")]
    Node,

    [EnumMember(Value = "panel"), Display(Name = "Electrical panel")]
    [Description("Feeds breakers. Can show the power its breakers do not account for.")]
    Panel,

    [EnumMember(Value = "breaker"), Display(Name = "Breaker / circuit")]
    [Description("A circuit that feeds other nodes.")]
    Breaker,

    [EnumMember(Value = "inverter"), Display(Name = "Inverter")]
    [Description("Takes in solar, battery and grid. Can show the power its outputs do not account for.")]
    Inverter,

    [EnumMember(Value = "battery"), Display(Name = "Battery")]
    [Description("Offers charge and discharge, state of charge and storage size. Counts as battery in the totals unless Balance is set.")]
    Battery,

    [EnumMember(Value = "solar"), Display(Name = "Solar / PV")]
    [Description("Counts as solar in the totals unless Balance is set.")]
    Solar,

    [EnumMember(Value = "grid"), Display(Name = "Grid")]
    [Description("Offers import and export. Counts as grid in the totals unless Balance is set.")]
    Grid,

    [EnumMember(Value = "load"), Display(Name = "Load")]
    [Description("Where power is used. It feeds nothing, and counts as home use unless Balance is set.")]
    Load,
}

public enum NodeMode
{
    [EnumMember(Value = "none"), Display(Name = "None (nothing inferred)")]
    [Description("No data unless it has its own reading or children.")]
    None,

    [EnumMember(Value = "auto"), Display(Name = "Auto (aggregate)")]
    [Description("The sum of its children. If it is the only feeder of a node, what that node uses. With several unmeasured feeders, set one to Residual.")]
    Auto,

    [EnumMember(Value = "static"), Display(Name = "Static (fixed value)")]
    [Description("A number you enter. Use it for a constant load you cannot measure.")]
    Static,

    [EnumMember(Value = "residual"), Display(Name = "Residual (untracked feeder)")]
    [Description("What the node it feeds still needs after its other feeders. Use it for the one feeder you cannot measure.")]
    Residual,

    [EnumMember(Value = "untracked"), Display(Name = "Untracked (child of a measured parent)")]
    [Description("What its measured parent uses beyond the parent's other children. Empty if the parent has no reading.")]
    Untracked,
}

public enum WiringType
{
    [EnumMember(Value = "series"), Display(Name = "Series")]
    [Description("Volts add, amps are shared. For panels in one string.")]
    Series,

    [EnumMember(Value = "parallel"), Display(Name = "Parallel")]
    [Description("Amps add, volts are shared. For strings joined at a combiner.")]
    Parallel,
}

public enum GroupExpand
{
    [EnumMember(Value = "replace"), Display(Name = "Replace with members")]
    [Description("The members take the group's place.")]
    Replace,

    [EnumMember(Value = "parents"), Display(Name = "Nest members as parents")]
    [Description("The group stays, with its members drawn feeding it.")]
    Parents,

    [EnumMember(Value = "children"), Display(Name = "Nest members as children")]
    [Description("The group stays, with its members drawn as what it feeds.")]
    Children,
}

public enum SourceType
{
    [EnumMember(Value = "mqtt"), Display(Name = "MQTT topic")]
    [Description("Reads a topic on the broker. Updates when the device sends.")]
    MQTT,

    [EnumMember(Value = "modbus"), Display(Name = "Modbus TCP")]
    [Description("Reads a register from a connection on the Modbus page.")]
    Modbus,

    [EnumMember(Value = "emoncms"), Display(Name = "EmonCMS feed")]
    [Description("Reads the current value of an EmonCMS feed.")]
    EmonCMS,

    [EnumMember(Value = "homeassistant"), Display(Name = "Home Assistant entity")]
    [Description("Reads the state of a Home Assistant entity.")]
    HomeAssistant,

    [EnumMember(Value = "derived"), Display(Name = "Calculated")]
    [Description("Works it out from this node's other readings, such as current from power and voltage.")]
    Derived,
}

public enum EnergyCounter
{
    [EnumMember(Value = "lifetime"), Display(Name = "Lifetime")]
    [Description("A total that only goes up. If the device resets it every day, energy stops publishing after midnight.")]
    Lifetime,

    [EnumMember(Value = "period"), Display(Name = "Daily")]
    [Description("A total the device resets every day. If it never resets, its whole total shows as today's.")]
    Period,
}

public enum SourceDirection
{
    [EnumMember(Value = "out"), Display(Name = "Out")]
    [Description("Battery discharge, grid import or solar production.")]
    Out,

    [EnumMember(Value = "in"), Display(Name = "In")]
    [Description("Battery charge or grid export.")]
    In,

    [EnumMember(Value = "split"), Display(Name = "Split")]
    [Description("One reading for both: positive counts as out, negative as in.")]
    Split,
}

public enum ModbusBank
{
    [EnumMember(Value = "holding"), Display(Name = "Holding")]
    [Description("Function 3. If reads fail or return zeros, try Input.")]
    Holding,

    [EnumMember(Value = "input"), Display(Name = "Input")]
    [Description("Function 4. Often used for live measurements.")]
    Input,
}

public enum ModbusDataType
{
    [EnumMember(Value = "uint16")]
    [Description("One register, 0 to 65,535.")]
    UInt16,

    [EnumMember(Value = "int16")]
    [Description("One register, -32,768 to 32,767. Use it when a small negative value shows as about 65,000.")]
    Int16,

    [EnumMember(Value = "uint32")]
    [Description("Two registers, whole numbers from 0. Common for energy totals.")]
    UInt32,

    [EnumMember(Value = "int32")]
    [Description("Two registers, whole numbers that can be negative.")]
    Int32,

    [EnumMember(Value = "float32")]
    [Description("Two registers, decimal numbers.")]
    Float32,
}

public enum ModbusWordOrder
{
    [EnumMember(Value = "big"), Display(Name = "Big")]
    [Description("High word first (ABCD).")]
    Big,

    [EnumMember(Value = "little"), Display(Name = "Little")]
    [Description("Low word first (CDAB). Try it when a 32-bit value is far too large.")]
    Little,
}

public enum WireConductor
{
    [EnumMember(Value = "copper"), Display(Name = "Copper")]
    [Description("Carries more current than aluminium at the same size.")]
    Copper,

    [EnumMember(Value = "aluminium"), Display(Name = "Aluminium")]
    [Description("Needs a larger size than copper for the same current.")]
    Aluminium,
}

public enum BreakerStateChoice
{
    [EnumMember(Value = "identified"), Display(Name = "Identified")]
    [Description("You know what this breaker feeds.")]
    Identified,

    [EnumMember(Value = "unknown"), Display(Name = "Not identified yet")]
    [Description("Nobody has checked what it feeds. Shown as ???? on the panel.")]
    Unknown,

    [EnumMember(Value = "unused"), Display(Name = "Unused slot")]
    [Description("An empty slot, or a breaker that feeds nothing.")]
    Unused,
}

public enum ModbusFraming
{
    [EnumMember(Value = "auto"), Display(Name = "Auto")]
    [Description("Tries Modbus TCP, then RTU over TCP, and uses the one that answers.")]
    Auto,

    [EnumMember(Value = "tcp"), Display(Name = "Modbus TCP")]
    [Description("For devices and gateways that speak Modbus TCP themselves.")]
    TCP,

    [EnumMember(Value = "rtu-over-tcp"), Display(Name = "RTU over TCP")]
    [Description("For RS485 gateways in raw or transparent mode.")]
    RTUOverTCP,
}

public enum FlowMetric
{
    [EnumMember(Value = "realpower"), Display(Name = "Power")]
    [Description("The power in use now, in watts.")]
    RealPower,

    [EnumMember(Value = "apparentpower"), Display(Name = "Apparent power")]
    [Description("Volts times amps, in VA. At or above the real power.")]
    ApparentPower,

    [EnumMember(Value = "energy"), Display(Name = "Energy")]
    [Description("The total used or produced so far, in kWh.")]
    Energy,

    [EnumMember(Value = "energy_d"), Display(Name = "Energy Daily")]
    [Description("Energy since the start of the day, in kWh.")]
    EnergyDaily,

    [EnumMember(Value = "current"), Display(Name = "Current")]
    [Description("In amps. For a 240 V circuit measured per leg, use Current L1 and L2.")]
    Current,

    [EnumMember(Value = "current_l1"), Display(Name = "Current L1")]
    [Description("Amps on leg 1 of a split-phase circuit.")]
    CurrentL1,

    [EnumMember(Value = "current_l2"), Display(Name = "Current L2")]
    [Description("Amps on leg 2 of a split-phase circuit.")]
    CurrentL2,

    [EnumMember(Value = "voltage"), Display(Name = "Voltage")]
    [Description("In volts. Shown on this node only.")]
    Voltage,

    [EnumMember(Value = "frequency"), Display(Name = "Frequency")]
    [Description("In hertz. Shown on this node only.")]
    Frequency,

    [EnumMember(Value = "powerfactor"), Display(Name = "Power factor")]
    [Description("Real power divided by apparent power, up to 1.")]
    PowerFactor,

    [EnumMember(Value = "soc"), Display(Name = "State of charge")]
    [Description("How full a battery is, in percent.")]
    StateOfCharge,

    [EnumMember(Value = "percent"), Display(Name = "Percentage")]
    [Description("Any other percentage, such as humidity.")]
    Percent,

    [EnumMember(Value = "temperature"), Display(Name = "Temperature")]
    [Description("In °C or K. Convert °F before sending it.")]
    Temperature,
}

public enum LogSeverity
{
    [Description("Everything. Very large logs; use it only while tracing a problem.")]
    Verbose,

    [Description("Adds the detail needed to troubleshoot, such as each failed device read.")]
    Debug,

    [Description("Normal activity, warnings and errors.")]
    Information,

    [Description("Only problems and errors.")]
    Warning,

    [Description("Only failures.")]
    Error,

    [Description("Only failures that stop the app.")]
    Fatal,
}

public enum LogRollover
{
    [Description("One file that is never rolled over. It keeps growing.")]
    Infinite,

    [Description("A new file every year.")]
    Year,

    [Description("A new file every month.")]
    Month,

    [Description("A new file every day.")]
    Day,

    [Description("A new file every hour.")]
    Hour,

    [Description("A new file every minute.")]
    Minute,
}

public enum CurrencySymbol
{
    [EnumMember(Value = "$")]
    [Display(Name = "$ Dollar")]
    [Description("US dollar, or any currency written $.")]
    Dollar,

    [EnumMember(Value = "€")]
    [Display(Name = "€ Euro")]
    [Description("EUR.")]
    Euro,

    [EnumMember(Value = "£")]
    [Display(Name = "£ Pound")]
    [Description("GBP, or any other pound.")]
    Pound,

    [EnumMember(Value = "¥")]
    [Display(Name = "¥ Yen / Yuan")]
    [Description("JPY or CNY.")]
    Yen,

    [EnumMember(Value = "₹")]
    [Display(Name = "₹ Rupee")]
    [Description("INR.")]
    Rupee,

    [EnumMember(Value = "₩")]
    [Display(Name = "₩ Won")]
    [Description("KRW.")]
    Won,

    [EnumMember(Value = "A$")]
    [Display(Name = "A$ Australian dollar")]
    [Description("AUD.")]
    AustralianDollar,

    [EnumMember(Value = "C$")]
    [Display(Name = "C$ Canadian dollar")]
    [Description("CAD.")]
    CanadianDollar,

    [EnumMember(Value = "NZ$")]
    [Display(Name = "NZ$ New Zealand dollar")]
    [Description("NZD.")]
    NewZealandDollar,

    [EnumMember(Value = "R$")]
    [Display(Name = "R$ Brazilian real")]
    [Description("BRL.")]
    Real,

    [EnumMember(Value = "CHF")]
    [Display(Name = "CHF Swiss franc")]
    [Description("CHF.")]
    Franc,

    [EnumMember(Value = "kr")]
    [Display(Name = "kr Krone / Krona")]
    [Description("DKK, NOK, SEK or ISK.")]
    Krone,

    [EnumMember(Value = "zł")]
    [Display(Name = "zł Złoty")]
    [Description("PLN.")]
    Zloty,

    [EnumMember(Value = "Kč")]
    [Display(Name = "Kč Czech koruna")]
    [Description("CZK.")]
    Koruna,

    [EnumMember(Value = "R")]
    [Display(Name = "R Rand")]
    [Description("ZAR.")]
    Rand,

    [EnumMember(Value = "₺")]
    [Display(Name = "₺ Turkish lira")]
    [Description("TRY.")]
    Lira,
}
