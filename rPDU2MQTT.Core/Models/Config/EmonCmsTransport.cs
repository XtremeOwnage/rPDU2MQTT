using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

public enum EmonCmsTransport
{
    [Display(Name = "HTTP")]
    [Description("Posts to the EmonCMS web API. Needs the URL and API key.")]
    Http,

    [Display(Name = "MQTT")]
    [Description("Publishes to this app's broker. EmonCMS must read its inputs from the same broker.")]
    Mqtt,
}
