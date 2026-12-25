using System.Text.Json;

namespace rPDU2MQTT.Core.Flow;

/// <summary>Where <see cref="PeriodCounterAudit"/>'s verdicts live between restarts, keyed by node|source|direction.</summary>
public interface IPeriodAuditStore
{
    /// <summary>Everything known so far.</summary>
    IReadOnlyDictionary<string, PeriodCounterAudit.State> Load();

    /// <summary>False when the store could not be read, as opposed to holding nothing.</summary>
    bool TryLoad(out IReadOnlyDictionary<string, PeriodCounterAudit.State> states)
    {
        states = Load();
        return true;
    }

    /// <summary>Persist the whole set.</summary>
    void Save(IReadOnlyDictionary<string, PeriodCounterAudit.State> states);
}

/// <summary>Keeps the verdicts in memory only.</summary>
public sealed class MemoryPeriodAuditStore : IPeriodAuditStore
{
    private IReadOnlyDictionary<string, PeriodCounterAudit.State> held = new Dictionary<string, PeriodCounterAudit.State>();
    public IReadOnlyDictionary<string, PeriodCounterAudit.State> Load() => held;
    public void Save(IReadOnlyDictionary<string, PeriodCounterAudit.State> states) => held = states;
}

/// <summary>One JSON file beside the energy totals, replaced atomically.</summary>
public sealed class FilePeriodAuditStore(string path, Action<string>? warn = null) : IPeriodAuditStore
{
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };

    public IReadOnlyDictionary<string, PeriodCounterAudit.State> Load()
    {
        try
        {
            if (!File.Exists(path)) return new Dictionary<string, PeriodCounterAudit.State>();
            return JsonSerializer.Deserialize<Dictionary<string, PeriodCounterAudit.State>>(File.ReadAllText(path))
                   ?? new Dictionary<string, PeriodCounterAudit.State>();
        }
        catch (Exception ex)
        {
            warn?.Invoke($"Could not read the period-counter audit at {path} ({ex.Message}). Sources declared as "
                       + "daily counters are unproven until the next rollover.");
            return new Dictionary<string, PeriodCounterAudit.State>();
        }
    }

    public void Save(IReadOnlyDictionary<string, PeriodCounterAudit.State> states)
    {
        try
        {
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(states, Json));
            File.Move(tmp, path, overwrite: true);
        }
        catch (Exception ex)
        {
            warn?.Invoke($"Could not write the period-counter audit to {path} ({ex.Message}).");
        }
    }
}
