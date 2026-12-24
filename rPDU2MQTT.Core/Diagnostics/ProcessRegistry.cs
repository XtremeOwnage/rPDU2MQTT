namespace rPDU2MQTT.Core.Diagnostics;

public sealed record IntegrationReport
{
    public bool? Ok { get; init; }
    public DateTime? LastAttemptUtc { get; init; }
    public DateTime? LastSuccessUtc { get; init; }
    public string? LastError { get; init; }
    public int Count { get; init; }
}

/// <summary>One process's self-report — what the Status board lists.</summary>
public sealed record ProcessInfo
{
    public string Id { get; init; } = "";
    public string[] Roles { get; init; } = [];
    public string? Host { get; init; }
    public DateTime StartedUtc { get; init; }
    public string? Version { get; init; }
    public DateTime TimestampUtc { get; init; }
    public IReadOnlyDictionary<string, IntegrationReport> Integrations { get; init; } = new Dictionary<string, IntegrationReport>();
}

/// <summary>
/// Each process's latest self-report.
///
/// <para>
/// In one process this is a list of one, and that is the honest shape of it. The registry keeps the shape
/// so a split deployment's GUI can list every role process, and so a multi-process build could repopulate
/// it from elsewhere without the Status board or the diagnostics page changing.
/// </para>
/// </summary>
public sealed class ProcessRegistry
{
    /// <summary>A consumer marks a process stale once its last registration is older than this.</summary>
    public const int StaleAfterSeconds = 45;

    /// <summary>Kept well past "stale", so the GUI can show a recently-gone process as stale before it drops.</summary>
    private const int PruneAfterSeconds = 300;

    private readonly object gate = new();
    private readonly Dictionary<string, ProcessInfo> processes = new(StringComparer.Ordinal);

    public void Register(ProcessInfo info)
    {
        if (string.IsNullOrEmpty(info.Id)) return;
        lock (gate) processes[info.Id] = info;
    }

    /// <summary>Every process registered recently. Long-dead ones are dropped rather than shown forever.</summary>
    public IReadOnlyList<ProcessInfo> Active()
    {
        var cutoff = DateTime.UtcNow.AddSeconds(-PruneAfterSeconds);
        lock (gate)
        {
            foreach (var id in processes.Where(kv => kv.Value.TimestampUtc < cutoff).Select(kv => kv.Key).ToList())
                processes.Remove(id);
            return processes.Values.ToList();
        }
    }
}

public static class IntegrationReports
{
    public static IReadOnlyDictionary<string, IntegrationReport> Local(Integrations.IntegrationStatus? status)
        => (status?.All() ?? new Dictionary<string, Integrations.IntegrationStatus.Entry>())
               .Where(kv => kv.Value.LastAttemptUtc is not null)
               .ToDictionary(kv => kv.Key, kv => new IntegrationReport
               {
                   Ok = kv.Value.LastOk, LastAttemptUtc = kv.Value.LastAttemptUtc, LastSuccessUtc = kv.Value.LastSuccessUtc,
                   LastError = kv.Value.LastError, Count = kv.Value.Count,
               }, StringComparer.OrdinalIgnoreCase);

    /// <summary>One report for several instances: failed when any failed.</summary>
    public static IntegrationReport? Combine(IEnumerable<IntegrationReport?> reports)
    {
        var all = reports.OfType<IntegrationReport>().ToList();
        if (all.Count < 2) return all.FirstOrDefault();
        return new IntegrationReport
        {
            Ok = all.Any(r => r.Ok == false) ? false : all.All(r => r.Ok == true) ? true : null,
            LastAttemptUtc = all.Max(r => r.LastAttemptUtc),
            LastSuccessUtc = all.Max(r => r.LastSuccessUtc),
            LastError = all.FirstOrDefault(r => r.Ok == false)?.LastError,
            Count = all.Sum(r => r.Count),
        };
    }

    public static IntegrationReport? Freshest(IEnumerable<ProcessInfo> processes, string id)
        => processes.Where(p => (DateTime.UtcNow - p.TimestampUtc).TotalSeconds <= ProcessRegistry.StaleAfterSeconds)
                    .OrderByDescending(p => p.TimestampUtc)
                    .Select(p => p.Integrations.TryGetValue(id, out var r) ? r : null)
                    .FirstOrDefault(r => r is not null);
}
