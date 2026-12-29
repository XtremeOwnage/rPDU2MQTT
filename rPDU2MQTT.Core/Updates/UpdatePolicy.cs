using System.ComponentModel;

namespace rPDU2MQTT.Updates;

/// <summary>
/// How far the operator (#210) is allowed to move the deployed image when checking for updates. Bounds
/// the newest candidate relative to the currently-deployed version so an update never silently crosses a
/// boundary the operator wasn't told it could.
/// </summary>
public enum UpdatePolicy
{
    [Description("Fixes only, such as 1.2.3 to 1.2.9.")]
    Patch,

    [Description("Fixes and new features, such as 1.2.3 to 1.5.0. No breaking changes.")]
    Minor,

    [Description("Any newer release, such as 1.2.3 to 2.0.0. May need changes to your configuration.")]
    Major,
}
