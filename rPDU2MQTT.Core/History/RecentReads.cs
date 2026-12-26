namespace rPDU2MQTT.Core.History;

/// <summary>What was read from the store in the last few seconds, by series folder.</summary>
internal sealed class RecentReads
{
    private const long KeepMs = 10_000;

    private readonly object gate = new();
    private readonly Dictionary<string, Dictionary<string, (long At, object? Value)>> read = [];
    private readonly Dictionary<string, int> changes = [];
    private readonly HashSet<string> written = [];
    private HashSet<string> listed = [];
    private long? listedAt;
    private int cleared;

    public T Get<T>(string folder, string key, Func<T> load)
    {
        (int, int) before;
        lock (gate)
        {
            if (read.TryGetValue(folder, out var kept) && kept.TryGetValue(key, out var found) && Environment.TickCount64 - found.At < KeepMs) return (T)found.Value!;
            before = (cleared, changes.GetValueOrDefault(folder));
        }
        var at = Environment.TickCount64;
        var value = load();
        lock (gate)
            // Something written meanwhile may be missing from it.
            if (before == (cleared, changes.GetValueOrDefault(folder)))
                (read.TryGetValue(folder, out var kept) ? kept : read[folder] = [])[key] = (at, value);
        return value;
    }

    /// <summary>Does the store hold this series?</summary>
    public bool Has(string folder, Func<IReadOnlyList<string>> list)
    {
        int before;
        lock (gate)
        {
            if (written.Contains(folder)) return true;
            if (Environment.TickCount64 - listedAt < KeepMs) return listed.Contains(folder);
            before = cleared;
        }
        var at = Environment.TickCount64;
        var names = list().ToHashSet();
        lock (gate)
        {
            if (before == cleared) (listed, listedAt) = (names, at);
            return names.Contains(folder) || written.Contains(folder);
        }
    }

    /// <summary>A series was written to, so the store holds it.</summary>
    public void Wrote(string folder)
    {
        lock (gate) written.Add(folder);
    }

    public void Forget(string folder)
    {
        lock (gate)
        {
            read.Remove(folder);
            changes[folder] = changes.GetValueOrDefault(folder) + 1;
            // Another process may have added it since the list was read.
            if (!listed.Contains(folder)) listedAt = null;
        }
    }

    public void Clear()
    {
        lock (gate)
        {
            read.Clear();
            written.Clear();
            listedAt = null;
            cleared++;
        }
    }
}
