using rPDU2MQTT.Classes;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>Actions an integration offers.</summary>
public interface IIntegrationApi
{
    /// <summary>The actions, in display order.</summary>
    IReadOnlyList<IntegrationAction> Actions { get; }
}

/// <summary>What an action changes.</summary>
public enum ActionEffect
{
    /// <summary>Read-only.</summary>
    Read,
    /// <summary>Writes. Needs confirmation and a writable API.</summary>
    Write,
    /// <summary>Deletes. Needs confirmation.</summary>
    Destructive,
}

/// <summary>An integration action.</summary>
/// <param name="Name">Unique, lowercase; addressed as <c>prometheus/probe</c>.</param>
/// <param name="Title">Button text.</param>
/// <param name="Description">Shown beside the button and in the confirmation.</param>
/// <param name="Effect">Read, write or delete.</param>
/// <param name="Handler">Returns anything serialisable; null means no body.</param>
/// <param name="Listed">False: no GUI button.</param>
public sealed record IntegrationAction(
    string Name,
    string Title,
    string Description,
    ActionEffect Effect,
    Func<IntegrationActionContext, CancellationToken, Task<object?>> Handler,
    bool Listed = true);

/// <summary>An action's input.</summary>
/// <param name="Config">The live configuration.</param>
/// <param name="Args">Arguments as strings.</param>
/// <param name="Body">Raw JSON request body, if any.</param>
public sealed record IntegrationActionContext(Config Config, IReadOnlyDictionary<string, string?> Args, string? Body = null)
{
    /// <summary>Settings classes declared by loaded plugins, if known.</summary>
    public Services.Gui.PluginSchemaSections? Plugins { get; init; }

    /// <summary>An argument, or null when the caller did not supply it.</summary>
    public string? Arg(string name) => Args.TryGetValue(name, out var v) ? v : null;

    /// <summary>An integer argument, or <paramref name="fallback"/>.</summary>
    public int Int(string name, int fallback = 0)
        => int.TryParse(Arg(name), out var v) ? v : fallback;

    /// <summary>A boolean argument: "true", "1" or "yes".</summary>
    public bool Flag(string name)
        => Arg(name) is { } v && (v.Equals("true", StringComparison.OrdinalIgnoreCase) || v is "1" || v.Equals("yes", StringComparison.OrdinalIgnoreCase));
}
