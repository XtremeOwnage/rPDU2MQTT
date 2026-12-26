using rPDU2MQTT.Models.Config.Schemas;
using System.Text.Json.Serialization;
using YamlDotNet.Serialization;

namespace rPDU2MQTT.Models.Config;

[YamlSerializable]
public class Overrides
{
    [YamlMember(Alias = "PDU", DefaultValuesHandling = DefaultValuesHandling.OmitNull, Description = "Change how the PDU itself is named and shown.")]
    [JsonPropertyName("PDU")]
    public EntityOverride rPDU2MQTT { get; set; } = new();

    [YamlMember(Alias = "Devices", DefaultValuesHandling = DefaultValuesHandling.OmitNull, Description = "Change how each device and its outlets are named and shown.")]
    public Dictionary<string, DeviceOverride?> Devices { get; set; } = new();

    [YamlMember(Alias = "Measurements", DefaultValuesHandling = DefaultValuesHandling.OmitNull, Description = "Change how each measurement is named, or turn it off.")]
    public Dictionary<string, EntityOverride?> Measurements { get; set; } = new();

    [YamlMember(Alias = "OneviewGroups", DefaultValuesHandling = DefaultValuesHandling.OmitNull, Description = "Change how OneView groups are named and shown.")]
    [JsonPropertyName("OneviewGroups")]
    public OneviewGroupOverrides GroupOverrides { get; set; } = new();
}
