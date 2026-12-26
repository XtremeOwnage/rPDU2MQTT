using System.ComponentModel;

namespace rPDU2MQTT.Models.Config;

/// <summary>
/// A user-defined topic shape for the MQTT Import page — how to read one publisher's topics.
///
/// <para>
/// A topic carries neither unit nor quantity. <see cref="Metrics"/> declares the quantity per captured
/// measure; the unit is selected at import time, with the sampled payload shown alongside.
/// </para>
/// </summary>
public class MqttImportProfile
{
    [Description("Name shown in the MQTT Import source list.")]
    public string Name { get; set; } = "";

    [Description("Topics to search, e.g. 'tele/#'. Avoid a bare '#': some brokers refuse it.")]
    public string Filter { get; set; } = "";

    [Description("Topic layout. {device} and {measure} mark the parts to read and '+' matches any one level, e.g. 'tele/{device}/SENSOR/{measure}'. Both can be in one level: 'esphome/devices/+/sensor/{device}_{measure}/state' reads 'n30_2_1_current' as device 'n30_2_1' and measure 'current'. The measure must be listed under Metrics.")]
    public string Pattern { get; set; } = "";

    [Description("Field holding the value when the payload is JSON — dotted for nesting. Leave blank when the payload is the bare number.")]
    public string? JsonField { get; set; }

    [Description("What each {measure} is, e.g. Power is realpower. Measures not listed are ignored. Use 'energy_d' for an energy counter the device resets every day.")]
    [MapColumns("Captured {measure}", "Metric it supplies", "e.g. the topic '…/sensor/power/state' captures 'power', which supplies realpower")]
    // The choices come from the unit table rather than a list written out here, so a metric added there is
    // offered here without this file changing — and cannot be offered here without being understood there.
    [MetricItemChoices]
    public Dictionary<string, string> Metrics { get; set; } = new();

    [Description("Tags added to every node imported with this profile. Exclude one of them on a destination to avoid sending readings back where they came from.")]
    [TagChoices]
    public List<string> Tags { get; set; } = new();
}
