using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

public enum IPVersion
{
    [Description("Same as Prefer IPv4.")]
    Auto,

    [Display(Name = "Prefer IPv4")]
    [Description("Tries IPv4 first, then IPv6.")]
    PreferIPv4,

    [Display(Name = "Prefer IPv6")]
    [Description("Tries IPv6 first, then IPv4.")]
    PreferIPv6,
}

public enum PluginIPVersion
{
    [Description("Uses the IP Version set in System > Network.")]
    Inherit,

    [Display(Name = "Prefer IPv4")]
    [Description("Tries IPv4 first, then IPv6.")]
    PreferIPv4,

    [Display(Name = "Prefer IPv6")]
    [Description("Tries IPv6 first, then IPv4.")]
    PreferIPv6,
}
