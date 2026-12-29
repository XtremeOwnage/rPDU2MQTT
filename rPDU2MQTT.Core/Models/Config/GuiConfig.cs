using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using YamlDotNet.Serialization;

namespace rPDU2MQTT.Models.Config;

/// <summary>
/// Configuration for the optional embedded web GUI used to view, edit and test the configuration.
/// </summary>
public class GuiConfig
{
    [DefaultValue(false)]
    [NotEditableInGui("Turning the GUI off from inside the GUI would lock you out of the only place you could turn it back on. Set it where the deployment is defined — the Helm values, the container environment, or config.yaml.")]
    [Description("Enable the embedded configuration web GUI.")]
    [FeatureToggle]
    public bool Enabled { get; set; }

    [DefaultValue(true)]
    [Description("Show links to the documentation and the GitHub page in the GUI. Turn off for a cleaner look on a shared screen.")]
    public bool ShowProjectLink { get; set; } = true;

    [DefaultValue("auto")]
    [Choices(typeof(DistanceUnit))]
    [Description("How distances and sizes are shown on the floor plans.")]
    public string DistanceUnits { get; set; } = "auto";

    [DefaultValue("auto")]
    [Choices(typeof(TemperatureUnit))]
    [Description("How temperatures are shown.")]
    public string TemperatureUnits { get; set; } = "auto";

    [Display(Name = "Price per kWh")]
    [Description("What one kWh costs you. Set it to chart energy as cost on the Trends pages.")]
    public double? EnergyPrice { get; set; }

    [DefaultValue("$")]
    [SuggestedChoices(typeof(CurrencySymbol))]
    [Description("The currency symbol cost is shown with. Pick Other to type one that is not listed.")]
    public string Currency { get; set; } = "$";

    [DefaultValue(8080)]
    [Description("Port the configuration GUI listens on.")]
    public int Port { get; set; } = 8080;

    [DefaultValue(true)]
    [HiddenInGui]
    [Description("Require sign-in for the built-in kiosk Overview. Replaced by each view's own setting once the Kiosk page is saved.")]
    public bool KioskAuth { get; set; } = true;

    [SettingPage("Authentication")]
    [DefaultValue(GuiAuthType.Basic)]
    [Display(Name = "Method")]
    [Description("How users sign in to the GUI.")]
    public GuiAuthType AuthType { get; set; } = GuiAuthType.Basic;

    [SettingPage("Authentication")]
    [VisibleWhen(nameof(AuthType), nameof(GuiAuthType.Basic))]
    [Description("Username required to access the GUI (HTTP Basic auth).")]
    public string Username { get; set; } = "admin";

    [SettingPage("Authentication")]
    [VisibleWhen(nameof(AuthType), nameof(GuiAuthType.Basic))]
    [YamlMember(DefaultValuesHandling = DefaultValuesHandling.OmitNull)]
    [Description("Password required to access the GUI (HTTP Basic auth). Required unless OIDC is enabled.")]
    public string? Password { get; set; }

    [SettingPage("Authentication")]
    [VisibleWhen(nameof(AuthType), nameof(GuiAuthType.Oidc))]
    [Description("OpenID Connect (SSO) settings.")]
    public OidcConfig Oidc { get; set; } = new();

    [SettingPage("Authentication")]
    [VisibleWhen(nameof(AuthType), nameof(GuiAuthType.Basic), nameof(GuiAuthType.Oidc))]
    [Display(Name = "Trusted networks")]
    [YamlMember(DefaultValuesHandling = DefaultValuesHandling.OmitEmptyCollections)]
    [Description("Addresses or CIDR ranges given read-only access without signing in, e.g. 10.100.64.247/32 for a wall display. Changes still need sign-in. Leave empty to require sign-in for everyone.")]
    public List<string> TrustedNetworks { get; set; } = new();

    [SettingPage("Authentication")]
    [VisibleWhen(nameof(AuthType), nameof(GuiAuthType.Basic), nameof(GuiAuthType.Oidc))]
    [Display(Name = "Trusted proxies")]
    [YamlMember(DefaultValuesHandling = DefaultValuesHandling.OmitEmptyCollections)]
    [Description("Addresses or CIDR ranges of reverse proxies whose X-Forwarded-For header is used to find the client address for Trusted networks. Leave empty to use the connecting address.")]
    public List<string> TrustedProxies { get; set; } = new();
}
