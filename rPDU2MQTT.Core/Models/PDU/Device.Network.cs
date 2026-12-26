using System.Net;
using System.Text.Json.Serialization;

namespace rPDU2MQTT.Models.PDU;

public partial class Device
{
    private string? mac;

    /// <summary>The device's own IP address.</summary>
    [JsonIgnore]
    public string? IpAddress { get; set; }

    /// <summary>The device's own MAC address, kept as <c>aa:bb:cc:dd:ee:ff</c>.</summary>
    [JsonIgnore]
    public string? MacAddress { get => mac; set => mac = FormatMac(value); }

    [JsonIgnore]
    public string? Firmware { get; set; }

    [JsonIgnore]
    public string? Hardware { get; set; }

    /// <summary>Home Assistant device connections, or null when neither address is known.</summary>
    public List<string[]>? Connections()
    {
        var list = new List<string[]>();
        if (!string.IsNullOrWhiteSpace(MacAddress)) list.Add(["mac", MacAddress]);
        if (IPAddress.TryParse(IpAddress, out _)) list.Add(["ip", IpAddress!]);
        return list.Count > 0 ? list : null;
    }

    private static string? FormatMac(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var hex = new string(value.Where(char.IsAsciiHexDigit).ToArray()).ToLowerInvariant();
        return hex.Length == 12 ? string.Join(':', hex.Chunk(2).Select(c => new string(c))) : value.Trim();
    }
}
