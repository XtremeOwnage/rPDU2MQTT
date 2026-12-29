using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using rPDU2MQTT.Models.Config;

namespace rPDU2MQTT.Plugin.Tigo;

public sealed class TigoSettings
{
    [DefaultValue(false)]
    [Description("Read Tigo TS4 optimizers from a TAP's RS485 bus.")]
    public bool Enabled { get; set; }

    [Description("One entry per TAP bus. Each needs an RS485-to-Ethernet gateway set to raw TCP, 38400 baud, 8N1.")]
    public List<TigoConnection> Connections { get; set; } = [];

    [DefaultValue(180)]
    [Description("Seconds without a report before an optimizer's readings are dropped. While other optimizers on the bus still report, a quiet one reads 0 W. Raise it if panels drop out between reports.")]
    public int StaleSeconds { get; set; } = 180;
}

public sealed class TigoConnection
{
    [Description("A short id, such as 'roof'. Learned panel serials and last readings are saved under it, so changing it starts those over.")]
    public string Id { get; set; } = "";

    [Description("Shown on the status and Solar Array pages. Blank shows the id.")]
    public string? Name { get; set; }

    [DefaultValue(true)]
    [Description("Turn off to stop reading this bus and keep its settings.")]
    public bool Enabled { get; set; } = true;

    [Description("IP address or host name of the RS485-to-Ethernet gateway.")]
    public string Host { get; set; } = "";

    [DefaultValue(PluginIPVersion.Inherit)]
    [Display(Name = "IP Version")]
    [Description("Which address to try first when the host name has both.")]
    public PluginIPVersion IPVersion { get; set; } = PluginIPVersion.Inherit;

    internal bool IPv6First { get; set; }

    [DefaultValue(4196)]
    [Description("The gateway's raw TCP port. Waveshare defaults to 4196, USR-TCP232 to 8899.")]
    public int Port { get; set; } = 4196;

    // String, not enum: the plugin binder has no enum converter.
    [DefaultValue("Listen")]
    [Required]
    [AllowedValues("Listen", "Poll")]
    [Description("Listen: a Tigo CCA is on the bus, and its traffic is read without sending anything. Poll: there is no CCA, and the TAP is asked directly. Do not use Poll with a CCA connected.")]
    public string Mode { get; set; } = "Listen";

    /// <summary>Anything but "Poll" listens.</summary>
    [JsonIgnore]
    public TigoMode Kind => string.Equals(Mode?.Trim(), "Poll", StringComparison.OrdinalIgnoreCase) ? TigoMode.Poll : TigoMode.Listen;

    [Description("Poll mode only. The TAP's id in hex, such as 1202. Blank tries 1209 and 120A, so set it if your TAP uses another id.")]
    public string? GatewayId { get; set; }

    [DefaultValue(1000)]
    [Description("Poll mode only. Milliseconds between requests to the TAP. The lowest used is 200.")]
    public int PollIntervalMs { get; set; } = 1000;

    [DefaultValue(0.0056)]
    [Description("Converts the optimizer's raw current to amps. Power is worked out from it too. Change it only if current reads off by the same percentage on every panel.")]
    public double AmpsScale { get; set; } = TapPackets.DefaultAmpsScale;

    [JsonIgnore]
    public ushort? Gateway => ushort.TryParse((GatewayId ?? "").Trim().Replace("0x", "", StringComparison.OrdinalIgnoreCase),
        System.Globalization.NumberStyles.HexNumber, null, out var v) ? v : null;
}
