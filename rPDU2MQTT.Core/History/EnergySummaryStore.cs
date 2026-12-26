using System.Text.Json;
using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Core.History;

/// <summary>Week, month and year totals of each node's daily energy: one file per node, beside its daily totals.</summary>
public sealed class EnergySummaryStore(string root)
{
    // A Sunday, so weeks count from it.
    private static readonly DateOnly Epoch = new(2000, 1, 2);
    private const string Name = "summary.rts";

    /// <summary>What the stored totals were worked out from, and how far they reach.</summary>
    public sealed record Built(string Basis, DateOnly Through, IReadOnlyList<string> Nodes);

    private readonly object gate = new();
    private int generation;

    private string IndexPath => Path.Combine(root, "energy-summaries.json");

    /// <summary>Changes whenever the stored totals are invalidated.</summary>
    public int Generation => Volatile.Read(ref generation);

    /// <summary>Is a file, by its path within a series' directory, one of these?</summary>
    public static bool Holds(string relativePath)
        => relativePath == Name;

    private string PathFor(string node) => Path.Combine(root, LocalSeriesStore.FolderFor(node, EnergyPeriod.Metric), Name);

    public Built? Current()
    {
        try { return File.Exists(IndexPath) ? JsonSerializer.Deserialize<Built>(File.ReadAllText(IndexPath)) : null; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return null; }
    }

    /// <summary>The stored totals, or null when they were worked out from something other than <paramref name="basis"/>.</summary>
    public IEnergySummaries? For(string basis)
        => Current() is { } built && built.Basis == basis ? new View(this, built) : null;

    /// <summary>Stop the stored totals being read until they are worked out again.</summary>
    public void Invalidate()
    {
        lock (gate)
        {
            Interlocked.Increment(ref generation);
            if (File.Exists(IndexPath)) File.Delete(IndexPath);
        }
    }

    /// <summary>Let the totals written since <paramref name="since"/> be read, unless they were invalidated meanwhile.</summary>
    public bool Commit(Built built, int since)
    {
        lock (gate)
        {
            if (since != Generation) return false;
            Directory.CreateDirectory(root);
            var staged = IndexPath + ".tmp";
            File.WriteAllText(staged, JsonSerializer.Serialize(built));
            File.Move(staged, IndexPath, overwrite: true);
            return true;
        }
    }

    public void Write(string node, IEnumerable<(EnergySpan Span, DateOnly Start, double Total, int Days)> totals)
    {
        var slots = totals.Select(t => (Slot: Slot(t.Span, t.Start), t.Total, t.Days)).Where(t => t.Slot >= 0).ToList();
        if (slots.Count == 0) return;
        // Slots are found by period, not by time: the header's interval is not used.
        var file = SeriesFile.Create(PathFor(node), 1, Epoch.ToDateTime(TimeOnly.MinValue));
        file.WriteMany(slots.SelectMany(t => new[] { (t.Slot, t.Days > 0 ? t.Total : double.NaN), (t.Slot + 1, (double)t.Days) }));
    }

    /// <summary>A node's stored totals, read once.</summary>
    public Func<EnergySpan, DateOnly, (double Total, int Days)?> Read(string node)
    {
        var values = SeriesFile.Load(PathFor(node));
        return (span, start) => Slot(span, start) is >= 0 and var slot && slot + 1 < values.Length && !double.IsNaN(values[slot])
            ? (values[slot], (int)values[slot + 1]) : null;
    }

    // Two slots a period, the total and its days: a century of years, then of months, then weeks.
    private static long Slot(EnergySpan span, DateOnly start) => start < Epoch.AddDays(-1) || start.Year >= 2100 ? -1 : 2 * (span switch
    {
        EnergySpan.Year => start.Year - 2000,
        EnergySpan.Month => 100 + (start.Year - 2000) * 12 + start.Month - 1,
        _ => start < Epoch ? -1 : 1300 + (start.DayNumber - Epoch.DayNumber) / 7,
    });

    private sealed class View(EnergySummaryStore store, Built built) : IEnergySummaries
    {
        private readonly HashSet<string> nodes = new(built.Nodes, StringComparer.OrdinalIgnoreCase);
        public DateOnly Through => built.Through;
        public bool Covers(string node) => nodes.Contains(node);
        public Func<EnergySpan, DateOnly, (double Total, int Days)?> Read(string node) => store.Read(node);
    }
}
