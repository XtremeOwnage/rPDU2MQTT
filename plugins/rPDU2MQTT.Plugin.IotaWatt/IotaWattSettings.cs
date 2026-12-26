using System.ComponentModel;

namespace rPDU2MQTT.Plugin.IotaWatt;

public sealed class IotaWattSettings
{
    [DefaultValue(false)]
    [Description("Read IoTaWatt inputs and outputs over your local network.")]
    public bool Enabled { get; set; }

    [Description("One entry per IoTaWatt.")]
    public List<IotaWattDevice> Devices { get; set; } = [];

    [DefaultValue(10)]
    [Description("Seconds between readings. IoTaWatt stops sampling while it answers, so shorter times cost accuracy. The lowest used is 5.")]
    public int PollIntervalSeconds { get; set; } = 10;

    [DefaultValue(10)]
    [Description("Seconds before an unanswered request counts as failed. Raise it for a slow or weak Wi-Fi connection.")]
    public int TimeoutSeconds { get; set; } = 10;
}

public sealed class IotaWattDevice
{
    [Description("A short id, such as 'main'. Nodes pick this IoTaWatt by it. Changing it disconnects those nodes, and restarts lifetime energy from zero when Energy Since is blank.")]
    public string Id { get; set; } = "";

    [Description("A note for yourself. Nodes and status messages use the id.")]
    public string? Name { get; set; }

    [DefaultValue(true)]
    [Description("Turn off to stop reading this device and keep its settings.")]
    public bool Enabled { get; set; } = true;

    [Description("The address you open in a browser, such as http://iotawatt.local.")]
    public string Url { get; set; } = "";

    [Description("When lifetime energy starts counting, such as 2026-01-01. Blank starts at the first reading. Set it to include energy the IoTaWatt logged earlier. Changing it later makes lifetime energy jump.")]
    public string? EnergySince { get; set; }
}
