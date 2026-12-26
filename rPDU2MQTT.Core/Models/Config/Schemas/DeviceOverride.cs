using YamlDotNet.Serialization;

namespace rPDU2MQTT.Models.Config.Schemas;
/// <summary>
/// This represents device-level overrides.
/// </summary>
public class DeviceOverride : EntityOverride
{

    [YamlMember(Alias = "Outlets", DefaultValuesHandling = DefaultValuesHandling.OmitNull, Description = "Change how each outlet is named and shown.")]
    public Dictionary<int, EntityOverride?> Outlets { get; set; } = new();
}
