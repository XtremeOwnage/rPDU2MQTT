using System.Text.Json;
using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Services;

/// <summary>The period-counter audit's verdicts in Redis/Valkey, in a hash beside the energy totals.</summary>
public sealed class RedisPeriodAuditStore : IPeriodAuditStore
{
    private readonly ICacheClient cache;
    private readonly string key;
    private readonly Action<string>? warn;
    private bool complained;

    public RedisPeriodAuditStore(ICacheClient cache, string keyPrefix, Action<string>? warn = null)
    {
        this.cache = cache;
        this.key = (keyPrefix ?? "") + "periodaudit";
        this.warn = warn;
    }

    public IReadOnlyDictionary<string, PeriodCounterAudit.State> Load()
    {
        TryLoad(out var states);
        return states;
    }

    public bool TryLoad(out IReadOnlyDictionary<string, PeriodCounterAudit.State> states)
    {
        var read = new Dictionary<string, PeriodCounterAudit.State>();
        states = read;
        try
        {
            foreach (var (source, json) in cache.HashGetAll(key))
            {
                try
                {
                    if (JsonSerializer.Deserialize<PeriodCounterAudit.State>(json) is { } s) read[source] = s;
                }
                catch (JsonException ex)
                {
                    warn?.Invoke($"Period-counter audit for '{source}' in {key} is unreadable ({ex.Message}); "
                               + "that source is unproven until the next rollover.");
                }
            }
            return true;
        }
        catch (Exception ex)
        {
            Complain($"Could not read the period-counter audit from the cache ({ex.Message}). Sources declared as "
                   + "daily counters are unproven until it answers.");
            return false;
        }
    }

    public void Save(IReadOnlyDictionary<string, PeriodCounterAudit.State> states)
    {
        try
        {
            cache.HashSet(key, states.ToDictionary(kv => kv.Key, kv => JsonSerializer.Serialize(kv.Value)));
            complained = false;
        }
        catch (Exception ex)
        {
            Complain($"Could not write the period-counter audit to the cache ({ex.Message}). The verdicts hold in "
                   + "memory, but a restart before it recovers loses them.");
        }
    }

    // Logged once per outage.
    private void Complain(string message)
    {
        if (complained) return;
        complained = true;
        warn?.Invoke(message);
    }
}
