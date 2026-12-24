using rPDU2MQTT.Classes;

namespace rPDU2MQTT.Core.Integrations;

/// <summary>Every discovered integration and its capabilities.</summary>
public sealed class IntegrationRegistry
{
    private readonly IReadOnlyList<IIntegration> all;

    public IntegrationRegistry(IEnumerable<IIntegration> integrations)
        => all = integrations.OrderBy(i => i.Group).ThenBy(i => i.Id, StringComparer.Ordinal).ToList();

    /// <summary>Every registered integration, enabled or not.</summary>
    public IReadOnlyList<IIntegration> All => all;

    /// <summary>Case-insensitive lookup by id.</summary>
    public IIntegration? ById(string? id)
        => all.FirstOrDefault(i => string.Equals(i.Id, id, StringComparison.OrdinalIgnoreCase));

    /// <summary>Enabled, correctly configured integrations with capability <typeparamref name="T"/>.</summary>
    public IReadOnlyList<(IIntegration Integration, T Capability)> Ready<T>(Config cfg) where T : class
        => all.Where(i => i is T && i.Enabled(cfg) && i.Misconfigured(cfg) is null)
              .Select(i => (i, (T)(object)i))
              .ToList();

    /// <summary>Enabled integrations that cannot run, with the reason.</summary>
    public IReadOnlyList<(IIntegration Integration, string Reason)> Faulted(Config cfg)
        => all.Where(i => i.Enabled(cfg))
              .Select(i => (i, i.Misconfigured(cfg)))
              .Where(x => x.Item2 is not null)
              .Select(x => (x.i, x.Item2!))
              .ToList();

    /// <summary>The named action an integration offers, including standard capability actions, or null.</summary>
    public IntegrationAction? Action(string? integrationId, string? actionName, Func<ExportPass?>? passFor = null)
        => ById(integrationId) is { } i ? IntegrationActions.Find(i, actionName, passFor) : null;

    public static bool Has<T>(IIntegration integration) where T : class => integration is T;

    private static readonly (string Name, Type[] Interfaces)[] CapabilityTypes =
    [
        ("destination", [typeof(IMeasurementDestination)]),
        ("configures", [typeof(IConfigurationPublisher)]),
        ("history", [typeof(Flow.IMeasurementHistory)]),
        ("source", [typeof(Flow.IFlowValueSource)]),
        ("device", [typeof(IDeviceSourcePlugin), typeof(IPduInstanceProvider)]),
        ("control", [typeof(IDeviceControlPlugin), typeof(IPduInstanceProvider)]),
        ("values", [typeof(IValueSourcePlugin)]),
        ("discovers", [typeof(INodeProvider)]),
        ("actions", [typeof(IIntegrationApi)]),
        ("pages", [typeof(IGuiPageProvider)]),
        ("tests-unsaved", [typeof(IProbesUnsavedSettings)]),
    ];

    /// <summary>Capability names for display.</summary>
    public static IReadOnlyList<string> Capabilities(IIntegration integration)
        => CapabilityTypes.Where(c => c.Interfaces.Any(t => t.IsInstanceOfType(integration))).Select(c => c.Name).ToList();

    /// <summary>Capability names for a set of implemented interfaces, by full name.</summary>
    public static IReadOnlyList<string> Capabilities(IReadOnlySet<string> interfaces)
        => CapabilityTypes.Where(c => c.Interfaces.Any(t => interfaces.Contains(t.FullName!))).Select(c => c.Name).ToList();
}
