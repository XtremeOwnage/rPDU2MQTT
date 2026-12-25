namespace rPDU2MQTT.Core.Flow;

/// <summary>Holds every binding's verdict, applies <see cref="PeriodCounterAudit"/>, and saves changes in the background.</summary>
public sealed class PeriodAuditor : IPeriodAuditor, IDisposable
{
    private readonly IPeriodAuditStore store;
    private readonly Dictionary<string, PeriodCounterAudit.State> audit = new(StringComparer.Ordinal);
    private readonly Action<string> warn;
    private readonly object gate = new();
    private readonly object storeGate = new();   // always taken before gate
    private readonly Func<bool> mayPersist;
    private bool loaded;
    private bool dirty;
    private bool saving;

    /// <param name="mayPersist">Whether this process may write the verdicts; false on a standby.</param>
    public PeriodAuditor(IPeriodAuditStore store, Action<string>? warn = null, Func<bool>? mayPersist = null)
    {
        this.store = store;
        this.warn = warn ?? (m => Serilog.Log.Warning(m));
        this.mayPersist = mayPersist ?? (() => true);
        Reload();
    }

    /// <summary>Replace what is held with the shared record. A failed read keeps what is held.</summary>
    public void Reload()
    {
        lock (storeGate)
        {
            var read = store.TryLoad(out var states);
            lock (gate)
            {
                loaded = read;
                if (!read) return;
                audit.Clear();
                foreach (var (k, v) in states) audit[k] = v;
            }
        }
    }

    public IReadOnlyCollection<WithheldSource> Withheld
    {
        get
        {
            lock (gate)
                return PeriodCounterAudit.WithheldIn(audit)
                    .Select(w => new WithheldSource(w.Node, w.Source, w.Metric, w.Reason))
                    .ToList();
        }
    }

    public bool Allow(string nodeId, string source, string? direction, string periodKey, double value)
    {
        lock (gate)
        {
            var key = $"{nodeId}|{source}|{direction}";
            audit.TryGetValue(key, out var prior);
            var allowed = PeriodCounterAudit.Allow(audit, periodKey, nodeId, source, direction, value, warn);

            var next = audit.TryGetValue(key, out var after) ? after : null;
            if (mayPersist() && (prior is null || next is null
                || prior.PeriodKey != next.PeriodKey || prior.HighWater != next.HighWater || prior.Contradicted != next.Contradicted))
            {
                dirty = true;
                if (!saving)
                {
                    saving = true;
                    _ = Task.Run(SavePending);
                }
            }

            return allowed;
        }
    }

    private void SavePending()
    {
        while (true)
        {
            var saved = Flush();
            lock (gate)
            {
                if (saved && dirty) continue;
                saving = false;
                return;
            }
        }
    }

    /// <summary>Write any unsaved change now. False when the store could not be read or written.</summary>
    public bool Flush()
    {
        lock (storeGate)
        {
            try
            {
                lock (gate) if (!dirty) return true;
                if (!loaded && !TryMerge()) return false;

                Dictionary<string, PeriodCounterAudit.State> copy;
                lock (gate)
                {
                    copy = new(audit);
                    dirty = false;
                }
                store.Save(copy);
                return true;
            }
            catch (Exception ex)
            {
                warn($"Could not save the period-counter audit ({ex.Message}).");
                return false;
            }
        }
    }

    // Saving over a record that was never read would erase its verdicts.
    private bool TryMerge()
    {
        if (!store.TryLoad(out var states)) return false;
        lock (gate)
        {
            foreach (var (k, v) in states) audit[k] = v;
            loaded = true;
        }
        return true;
    }

    public void Dispose() => Flush();
}
