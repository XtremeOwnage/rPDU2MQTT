using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace rPDU2MQTT.Models.Config;

public enum GuiAuthType
{
    [Description("Sign in with the username and password below. The GUI does not start without a password.")]
    Basic,

    [Display(Name = "OIDC")]
    [Description("Sign in through an OpenID Connect provider. Needs the authority and client ID under OIDC.")]
    Oidc,

    [Description("No sign-in. Anyone who can reach the port can change everything.")]
    None,
}
