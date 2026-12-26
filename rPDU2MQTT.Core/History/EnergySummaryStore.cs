using System.Text.Json;
using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Core.History;

/// <summary>Week, month and year totals of each node's daily energy: one file per node, beside its daily totals.</summary>
public sealed class EnergySummaryStore(string root, SummaryKeep keep)
{
    private readonly SummaryKeep keep = keep;
    // A Sunday, so weeks count from it.
    private static readonly DateOnly Epoch = new(2000, 1, 2);
    private const string Name = "summary.rts";

    /// <summary>What the stored totals were worked out from, and how far they reach.</summary>
    public sealed record Built(string Basis, DateOnly Through, IReadOnlyList<string> Nodes, SummaryKeep? Keep = null);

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
        try
        {
            // Totals stored under other retention settings may lack some.
            return File.Exists(IndexPath) && JsonSerializer.Deserialize<Built>(File.ReadAllText(IndexPath)) is { } built && built.Keep == keep ? built : null;
        }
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
            File.WriteAllText(staged, JsonSerializer.Serialize(built with { Keep = keep }));
            File.Move(staged, IndexPath, overwrite: true);
            return true;
        }
    }

    public void Write(string node, IEnumerable<(EnergySpan Span, DateOnly Start, double Total, int Days)> totals)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        Drop(node, today);
        var slots = totals.Where(t => keep.Keeps(t.Span, t.Start.Year, today)).Select(t => (Slot: Slot(t.Span, t.Start), t.Total, t.Days)).Where(t => t.Slot >= 0).ToList();
        if (slots.Count == 0) return;
        // Slots are found by period, not by time: the header's interval is not used.
        var file = SeriesFile.Create(PathFor(node), 1, Epoch.ToDateTime(TimeOnly.MinValue));
        file.WriteMany(slots.SelectMany(t => new[] { (t.Slot, t.Days > 0 ? t.Total : double.NaN), (t.Slot + 1, (double)t.Days) }));
    }

    // The first days of the periods beginning in a year.
    private static IEnumerable<DateOnly> In(EnergySpan span, int year)
    {
        var start = EnergySpans.StartOf(span, new DateOnly(year, 1, 1));
        if (start.Year < year) start = EnergySpans.Next(span, start);
        for (; start.Year == year; start = EnergySpans.Next(span, start)) yield return start;
    }

    // Clear the totals no longer kept.
    private void Drop(string node, DateOnly today)
    {
        var gone = Enumerable.Range(2000, today.Year - 1999).SelectMany(y => EnergySpans.All.Where(s => !keep.Keeps(s, y, today)).SelectMany(s => In(s, y).Select(d => Slot(s, d))))
            .Where(s => s >= 0).ToList();
        if (gone.Count == 0) return;
        var held = SeriesFile.Load(PathFor(node));
        var clear = gone.Where(s => s + 1 < held.Length && !double.IsNaN(held[s])).SelectMany(s => new[] { (s, double.NaN), (s + 1, double.NaN) }).ToList();
        if (clear.Count > 0) SeriesFile.Open(PathFor(node))?.WriteMany(clear);
    }

    /// <summary>Clear every total of one length.</summary>
    internal void Clear(EnergySpan span, IReadOnlyList<string> folders)
    {
        Invalidate();
        var slots = Enumerable.Range(2000, 100).SelectMany(y => In(span, y)).Select(d => Slot(span, d)).Where(s => s >= 0).ToList();
        foreach (var path in folders.Select(f => Path.Combine(root, f, Name)))
        {
            var held = SeriesFile.Load(path);
            var clear = slots.Where(s => s + 1 < held.Length && !double.IsNaN(held[s])).SelectMany(s => new[] { (s, double.NaN), (s + 1, double.NaN) }).ToList();
            if (clear.Count > 0) SeriesFile.Open(path)?.WriteMany(clear);
        }
    }

    /// <summary>What is stored per week, month and year, in that order.</summary>
    internal IReadOnlyList<StoredTier> Measure(IReadOnlyList<string> folders)
    {
        var series = new int[3];
        var records = new long[3];
        var bytes = new long[3];
        var oldest = new DateOnly?[3];
        var thisYear = DateTime.UtcNow.Year;
        foreach (var folder in folders)
        {
            var values = SeriesFile.Load(Path.Combine(root, folder, Name));
            if (values.Length == 0) continue;
            for (var i = 0; i < 3; i++)
            {
                var held = Enumerable.Range(2000, thisYear - 1999).SelectMany(y => In(EnergySpans.All[i], y))
                    .Where(d => Slot(EnergySpans.All[i], d) is >= 0 and var s && s + 1 < values.Length && !double.IsNaN(values[s])).ToList();
                if (held.Count == 0) continue;
                series[i]++;
                records[i] += held.Count;
                bytes[i] += held.Count * 2L * SeriesFile.SlotBytes;
                if (oldest[i] is null || held[0] < oldest[i]) oldest[i] = held[0];
            }
        }
        return [.. EnergySpans.All.Select((s, i) => new StoredTier(s.ToString().ToLowerInvariant(), series[i], 0, records[i], bytes[i],
            oldest[i]?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc), keep.Of(s)))];
    }

    /// <summary>The first year a node has a total for, or null.</summary>
    public int? FirstYear(string node)
    {
        var values = SeriesFile.Load(PathFor(node));
        if (values.Length == 0) return null;
        return Enumerable.Range(2000, DateTime.UtcNow.Year - 1999).Select(y => (int?)y)
            .FirstOrDefault(y => EnergySpans.All.Any(s => In(s, y!.Value).Any(d => Slot(s, d) is >= 0 and var at && at < values.Length && !double.IsNaN(values[at]))));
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
        public bool Keeps(EnergySpan span, DateOnly start) => store.keep.Keeps(span, start.Year, DateOnly.FromDateTime(DateTime.UtcNow));
        public bool Covers(string node) => nodes.Contains(node);
        public Func<EnergySpan, DateOnly, (double Total, int Days)?> Read(string node) => store.Read(node);
    }
}
