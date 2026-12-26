using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Core.History;

/// <summary>One resolution of one series: how often it is stored, how it is chunked, and how long it is kept.</summary>
public sealed record SeriesTier(string Name, int IntervalSeconds, ChunkSpan Chunk, int KeepDays)
{
    /// <summary>Is it stored at all?</summary>
    public bool On => KeepDays > 0;

    /// <summary>The directory this resolution's chunks live in.</summary>
    public string Folder { get; init; } = Name;

    /// <summary>The calendar the buckets are cut on, or null for fixed intervals.</summary>
    public LocalDays? Days { get; init; }

    /// <summary>The time used to find a moment's chunk and slot.</summary>
    internal DateTime Stamp(DateTime at) => Days?.Stamp(at) ?? at;

    /// <summary>The moment a chunk's slot begins.</summary>
    internal DateTime At(DateTime stamp) => Days?.Start(stamp) ?? stamp;

    internal DateTime BucketStart(DateTime at)
        => Days is { } days ? days.Start(days.Stamp(at)) : new DateTime(at.Ticks - at.Ticks % TimeSpan.FromSeconds(IntervalSeconds).Ticks, DateTimeKind.Utc);

    internal DateTime BucketEnd(DateTime at)
        => Days is { } days ? days.Start(days.Stamp(at).AddDays(1)) : BucketStart(at).AddSeconds(IntervalSeconds);
}

/// <summary>Days of a time zone that begin at a set hour. A day is stored under its date at UTC midnight.</summary>
public sealed record LocalDays(TimeZoneInfo Zone, int StartHour)
{
    private const int MostKept = 200_000;
    // Time zone conversions, by quarter hour and by day: a year of steps asks for each many times over.
    private readonly ConcurrentDictionary<long, DateTime> stamps = new();
    private readonly ConcurrentDictionary<DateTime, DateTime> starts = new();

    public DateTime Stamp(DateTime utc)
    {
        var quarter = utc.Ticks / (15 * TimeSpan.TicksPerMinute);
        if (stamps.TryGetValue(quarter, out var known)) return known;
        if (stamps.Count > MostKept) stamps.Clear();
        return stamps[quarter] = DateTime.SpecifyKind(EnergyPeriod.Local(utc, Zone).AddHours(-StartHour).Date, DateTimeKind.Utc);
    }

    public DateTime Start(DateTime stamp)
    {
        if (starts.TryGetValue(stamp, out var known)) return known;
        if (starts.Count > MostKept) starts.Clear();
        return starts[stamp] = EnergyPeriod.Instant(stamp.AddHours(StartHour), Zone);
    }

    /// <summary>Is every day boundary on a whole UTC hour?</summary>
    public bool OnTheHour(DateTime utc) => Zone.GetUtcOffset(utc).Minutes == 0;

    public string Folder => Zone.BaseUtcOffset == TimeSpan.Zero && !Zone.SupportsDaylightSavingTime && StartHour == 0
        ? "day" : $"day.{string.Concat(Zone.Id.Select(c => char.IsLetterOrDigit(c) || c is '-' or '+' ? c : '_'))}.{StartHour:00}";
}

/// <summary>How much time one file holds.</summary>
public enum ChunkSpan { Day, Month, Year }

/// <summary>The bridge's own history: a directory of fixed-interval files, one per series per tier per chunk (#502).</summary>
public sealed class LocalSeriesStore
{
    /// <summary>How close to a day's end its last reading must be to stand for the day.</summary>
    private static readonly TimeSpan DayEnd = TimeSpan.FromHours(3);

    public string Root { get; }
    public IReadOnlyList<SeriesTier> Tiers { get; }
    public EnergySummaryStore Summaries { get; }
    public ReadingStatsStore Stats { get; }

    // Days cut at UTC midnight by earlier versions: read last, never written.
    private readonly SeriesTier? utcDays;

    /// <summary>How far back a read looks for the reading that was standing at a moment.</summary>
    private readonly int toleranceSeconds;

    public LocalSeriesStore(string root, int rawIntervalSeconds = 10, int toleranceSeconds = 30,
                            int rawKeepDays = 7, int minuteKeepDays = 90, int hourKeepDays = 730,
                            int dayKeepDays = 36500, TimeZoneInfo? zone = null, int dayStartHour = 0, SummaryKeep? keep = null)
    {
        Root = root;
        keep ??= new SummaryKeep(dayKeepDays);
        Summaries = new EnergySummaryStore(root, keep);
        var days = new LocalDays(zone ?? TimeZoneInfo.Utc, dayStartHour is >= 0 and <= 23 ? dayStartHour : 0);
        this.toleranceSeconds = Math.Max(1, toleranceSeconds);
        Tiers =
        [
            new SeriesTier("raw", Math.Max(1, rawIntervalSeconds), ChunkSpan.Day, Math.Max(1, rawKeepDays)),
            new SeriesTier("minute", 60, ChunkSpan.Month, Math.Max(1, minuteKeepDays)),
            new SeriesTier("hour", 3600, ChunkSpan.Year, Math.Max(0, hourKeepDays)),
            new SeriesTier("day", 86400, ChunkSpan.Year, Math.Max(0, dayKeepDays)) { Days = days, Folder = days.Folder },
        ];
        Stats = new ReadingStatsStore(this, days, keep);
        if (days.Folder != "day")
            utcDays = Tiers[^1] with { Days = new LocalDays(TimeZoneInfo.Utc, 0), Folder = "day" };
    }

    private SeriesTier Raw => Tiers[0];
    private SeriesTier Day => Tiers[^1];

    // Writes, roll-ups, imports and trimming each take this, so two of them never grow the same file at once.
    private readonly object gate = new();

    // --- Where a series lives ------------------------------------------------------------------------

    /// <summary>The directory one series' chunks live in.</summary>
    public static string FolderFor(string node, string metric)
    {
        var key = $"{node}|{metric}";
        var clean = new StringBuilder(key.Length);
        foreach (var c in key) clean.Append(char.IsLetterOrDigit(c) || c is '-' or '_' or '.' ? c : '_');
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)))[..8].ToLowerInvariant();
        var name = clean.ToString();
        if (name.Length > 96) name = name[..96];
        return $"{name}.{hash}";
    }

    private string PathFor(string node, string metric, SeriesTier tier, DateTime stamp) => PathFor(FolderFor(node, metric), tier, stamp);

    private string PathFor(string series, SeriesTier tier, DateTime stamp)
        => Path.Combine(Root, series, tier.Folder, $"{ChunkName(tier.Chunk, stamp)}.rts");

    private static string ChunkName(ChunkSpan span, DateTime whenUtc) => span switch
    {
        ChunkSpan.Day => whenUtc.ToString("yyyyMMdd"),
        ChunkSpan.Month => whenUtc.ToString("yyyyMM"),
        _ => whenUtc.ToString("yyyy"),
    };

    /// <summary>The moment a chunk begins — where its slot 0 sits.</summary>
    public static DateTime ChunkStart(ChunkSpan span, DateTime whenUtc)
    {
        var at = DateTime.SpecifyKind(whenUtc, DateTimeKind.Utc);
        return span switch
        {
            ChunkSpan.Day => new DateTime(at.Year, at.Month, at.Day, 0, 0, 0, DateTimeKind.Utc),
            ChunkSpan.Month => new DateTime(at.Year, at.Month, 1, 0, 0, 0, DateTimeKind.Utc),
            _ => new DateTime(at.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc),
        };
    }

    private SeriesFile Chunk(string node, string metric, SeriesTier tier, DateTime stamp) => Chunk(FolderFor(node, metric), tier, stamp);

    private SeriesFile Chunk(string series, SeriesTier tier, DateTime stamp)
    {
        var chunk = SeriesFile.Create(PathFor(series, tier, stamp), tier.IntervalSeconds, ChunkStart(tier.Chunk, stamp));
        recent.Wrote(series);
        return chunk;
    }

    // Day files and the list of series, kept for a few seconds: one page reads them several times.
    private readonly RecentReads recent = new();

    private SeriesFile? Snapshot(string node, string metric, SeriesTier tier, DateTime stamp) => Snapshot(FolderFor(node, metric), tier, stamp);

    private SeriesFile? Snapshot(string series, SeriesTier tier, DateTime stamp)
    {
        var path = PathFor(series, tier, stamp);
        return tier == Day ? recent.Get(series, path, () => SeriesFile.Snapshot(path)) : SeriesFile.Snapshot(path);
    }

    private SeriesFile? ExistingChunk(string node, string metric, SeriesTier tier, DateTime stamp)
        => SeriesFile.Open(PathFor(node, metric, tier, stamp));

    // --- Writing -------------------------------------------------------------------------------------

    /// <summary>Store one reading, at the resolution it arrived.</summary>
    public void Write(string node, string metric, DateTime atUtc, double value)
    {
        if (string.IsNullOrWhiteSpace(node) || string.IsNullOrWhiteSpace(metric) || !double.IsFinite(value)) return;
        lock (gate)
        {
            var chunk = Chunk(node, metric, Raw, atUtc);
            chunk.Write(chunk.SlotOf(atUtc), value);
        }
    }

    /// <summary>Store a sweep of readings taken at one moment: the readings of a series are written together.</summary>
    public void WriteSweep(DateTime atUtc, IEnumerable<(string Node, string Metric, double Value)> readings)
    {
        lock (gate)
        foreach (var series in readings.Where(r => double.IsFinite(r.Value))
                                       .GroupBy(r => (r.Node, r.Metric)))
        {
            var chunk = Chunk(series.Key.Node, series.Key.Metric, Raw, atUtc);
            var slot = chunk.SlotOf(atUtc);
            chunk.WriteMany(series.Select(r => (slot, r.Value)));
        }
    }

    /// <summary>Store another system's readings in every tier that keeps them, filling only empty slots unless `replace`.</summary>
    public int Import(string node, string metric, IEnumerable<(DateTime At, double Value)> readings, DateTime nowUtc, bool replace = false)
    {
        if (string.IsNullOrWhiteSpace(node) || string.IsNullOrWhiteSpace(metric)) return 0;
        var points = readings.Where(r => double.IsFinite(r.Value) && r.At <= nowUtc)
                             .Select(r => (At: DateTime.SpecifyKind(r.At, DateTimeKind.Utc), r.Value))
                             .OrderBy(r => r.At).ToList();
        var written = 0;
        var dailyTotal = metric == EnergyPeriod.Metric;
        lock (gate)
        {
            if (dailyTotal || metric == "energy") Summaries.Invalidate();
            var firstDays = ChunksIn(node, metric, Day).Count == 0;
            foreach (var tier in Tiers.Where(t => t.On))
            {
                var kept = nowUtc.AddDays(-tier.KeepDays);
                // The last reading of each bucket, as a roll-up would have stored it.
                var buckets = new Dictionary<DateTime, double>();
                foreach (var (at, value) in points)
                    if (at >= kept && !(dailyTotal && tier == Day && tier.BucketEnd(at) - at > DayEnd))
                        buckets[tier.Stamp(tier.BucketStart(at))] = value;
                foreach (var group in buckets.GroupBy(b => ChunkStart(tier.Chunk, b.Key)))
                {
                    var chunk = Chunk(node, metric, tier, group.Key);
                    var slots = group.Select(b => (chunk.SlotOf(b.Key), b.Value)).ToList();
                    if (replace) { chunk.WriteMany(slots); written += slots.Count; }
                    else written += chunk.WriteGaps(slots);
                }
            }
            Stats.Reset(node, metric, points.Select(r => r.At));
            if (firstDays) RollupDays(node, metric, nowUtc, int.MaxValue);
            recent.Forget(FolderFor(node, metric));
        }
        return written;
    }

    // --- Reading -------------------------------------------------------------------------------------

    /// <summary>The tier a window is best answered from.</summary>
    public SeriesTier TierFor(DateTime oldestUtc, int stepSeconds, DateTime nowUtc)
    {
        var kept = Tiers.Where(t => t.On && oldestUtc >= nowUtc.AddDays(-t.KeepDays)).ToList();
        if (kept.Count == 0) return Tiers.Last(t => t.On);
        return kept.LastOrDefault(t => t.IntervalSeconds <= Math.Max(1, stepSeconds)) ?? kept[0];
    }

    /// <summary>How far back a read looks for the reading standing at a moment, in that tier's slots.</summary>
    private int LookBack(SeriesTier tier) => tier == Raw
        ? Math.Max(1, (int)Math.Ceiling(Math.Max(toleranceSeconds, 5.0 * tier.IntervalSeconds) / tier.IntervalSeconds))
        : tier == Day ? 0 : 2;

    /// <summary>What a series read at one moment, or NaN when nothing was stored around it.</summary>
    public double ValueAt(string node, string metric, DateTime atUtc, DateTime? nowUtc = null)
        => AnyTier(node, metric, atUtc, TierFor(atUtc, 1, nowUtc ?? DateTime.UtcNow));

    /// <summary>The chosen tier's answer, else any other tier's.</summary>
    private double AnyTier(string node, string metric, DateTime atUtc, SeriesTier first)
    {
        var value = FromTier(node, metric, first, atUtc);
        if (!double.IsNaN(value)) return value;
        foreach (var tier in Tiers)
        {
            if (tier == first) continue;
            value = tier.IntervalSeconds > first.IntervalSeconds ? EndOfBucket(node, metric, tier, atUtc) : FromTier(node, metric, tier, atUtc);
            if (!double.IsNaN(value)) return value;
        }
        return utcDays is not null && metric != EnergyPeriod.Metric ? FromTier(node, metric, utcDays, atUtc) : double.NaN;
    }

    // A coarser bucket holds its last reading, so it only answers for the moment it ended.
    private double EndOfBucket(string node, string metric, SeriesTier tier, DateTime atUtc)
    {
        var end = tier.BucketStart(atUtc);
        var minute = tier.IntervalSeconds <= 60;
        if (!minute && (atUtc - end).TotalSeconds > toleranceSeconds) return double.NaN;
        var before = tier.Stamp(end.AddTicks(-1));
        var chunk = ExistingChunk(node, metric, tier, before);
        return chunk is null ? double.NaN : chunk.At(chunk.SlotOf(before), minute ? 2 : 0);
    }

    private double FromTier(string node, string metric, SeriesTier tier, DateTime atUtc)
    {
        var stamp = tier.Stamp(atUtc);
        var chunk = ExistingChunk(node, metric, tier, stamp);
        if (chunk is not null)
        {
            var found = chunk.At(chunk.SlotOf(stamp), LookBack(tier));
            if (!double.IsNaN(found)) return found;
        }
        if (tier.Days is not null) return double.NaN;

        // The moment may be the first of a chunk.
        var previous = ExistingChunk(node, metric, tier, ChunkStart(tier.Chunk, atUtc).AddSeconds(-1));
        if (previous is null) return double.NaN;
        var lastSlot = previous.Slots() - 1;
        var gap = (atUtc - previous.TimeOf(lastSlot)).TotalSeconds;
        return gap >= 0 && gap <= LookBack(tier) * (double)tier.IntervalSeconds ? previous.At(lastSlot, LookBack(tier)) : double.NaN;
    }

    /// <summary>One reading per step, NaN where the series has none.</summary>
    public double[] Series(string node, string metric, IReadOnlyList<DateTime> steps, DateTime? nowUtc = null)
    {
        var values = new double[steps.Count];
        Array.Fill(values, double.NaN);
        if (steps.Count == 0 || !recent.Has(FolderFor(node, metric), Folders)) return values;

        var now = nowUtc ?? DateTime.UtcNow;
        // The widest gap: the period in progress and a daylight-saving day are shorter than the rest.
        var stepSeconds = 1;
        for (var i = 1; i < steps.Count; i++) stepSeconds = Math.Max(stepSeconds, (int)Math.Round((steps[i] - steps[i - 1]).TotalSeconds));
        var tier = TierFor(steps[0], stepSeconds, now);
        // A step may stand on the latest reading within it.
        var reach = tier == Day ? Math.Max(0, stepSeconds / tier.IntervalSeconds - 1) : Math.Max(LookBack(tier), stepSeconds / tier.IntervalSeconds);

        // Walked chunk by chunk: the steps of one file are read in one pass rather than a seek per step.
        var present = Present(node, metric, tier);
        var at = 0;
        while (at < steps.Count)
        {
            var stamp = tier.Stamp(steps[at]);
            var chunkStart = ChunkStart(tier.Chunk, stamp);
            var chunk = present.Contains(ChunkName(tier.Chunk, stamp)) ? Snapshot(node, metric, tier, stamp) : null;
            var last = at;
            while (last + 1 < steps.Count && ChunkStart(tier.Chunk, tier.Stamp(steps[last + 1])) == chunkStart) last++;

            if (chunk is not null)
            {
                var first = Math.Max(0, chunk.SlotOf(stamp) - reach - 1);
                var end = chunk.SlotOf(tier.Stamp(steps[last]));
                var window = chunk.Read(first, (int)(end - first + 1));
                for (var i = at; i <= last; i++)
                {
                    if (Standing(tier, steps[i]) is not { } standing || chunk.SlotOf(tier.Stamp(standing)) < first) continue;
                    var slot = chunk.SlotOf(tier.Stamp(standing)) - first;
                    for (var back = Math.Min(slot, window.Length - 1); back >= 0 && slot - back <= reach; back--)
                        if (!double.IsNaN(window[back])) { values[i] = window[back]; break; }
                }
            }
            // A step this chunk had nothing for may still be answered by the chunk before it, or by another tier.
            at = last + 1;
        }

        // Steps the chosen tier lacks: one read per chunk of each other tier, not one per step.
        foreach (var other in Tiers)
        {
            if (other == tier || !other.On || !values.Any(double.IsNaN)) continue;
            FillFrom(node, metric, other, steps, values, endOfBucket: other.IntervalSeconds > tier.IntervalSeconds);
        }
        // Nothing finer kept: the bucket the step falls in.
        if (tier.IntervalSeconds > 60 && values.Any(double.IsNaN)) FillFrom(node, metric, tier, steps, values, endOfBucket: false);
        if (utcDays is not null && metric != EnergyPeriod.Metric && values.Any(double.IsNaN)) FillFrom(node, metric, utcDays, steps, values, endOfBucket: false);
        return values;
    }

    // An hour or day bucket holds its last reading, so a step stands on the bucket that ended at it.
    private DateTime? Standing(SeriesTier tier, DateTime step)
    {
        if (tier.IntervalSeconds <= 60) return step;
        var start = tier.BucketStart(step);
        if ((tier.BucketEnd(step) - step).TotalSeconds <= toleranceSeconds) return step;
        return (step - start).TotalSeconds <= toleranceSeconds ? start.AddTicks(-1) : null;
    }

    private HashSet<string> Present(string node, string metric, SeriesTier tier)
        => tier == Day ? recent.Get(FolderFor(node, metric), "", () => ChunksIn(node, metric, tier)) : ChunksIn(node, metric, tier);

    // One directory listing instead of a failed open per missing chunk.
    private HashSet<string> ChunksIn(string node, string metric, SeriesTier tier) => ChunksIn(FolderFor(node, metric), tier);

    private HashSet<string> ChunksIn(string series, SeriesTier tier)
    {
        var dir = Path.Combine(Root, series, tier.Folder);
        try { return Directory.EnumerateFiles(dir, "*.rts").Select(Path.GetFileNameWithoutExtension).ToHashSet()!; }
        catch (IOException) { return []; }
        catch (UnauthorizedAccessException) { return []; }
    }

    private void FillFrom(string node, string metric, SeriesTier tier, IReadOnlyList<DateTime> steps, double[] values, bool endOfBucket)
    {
        var minute = tier.IntervalSeconds <= 60;
        var back = endOfBucket ? (minute ? 2 : 0) : tier.Days is null ? LookBack(tier) : 0;
        var wanted = new List<(int Step, DateTime At)>();
        for (var i = 0; i < steps.Count; i++)
        {
            if (!double.IsNaN(values[i])) continue;
            if (!endOfBucket) { wanted.Add((i, tier.Stamp(steps[i]))); continue; }
            var end = tier.BucketStart(steps[i]);
            if (!minute && (steps[i] - end).TotalSeconds > toleranceSeconds) continue;
            wanted.Add((i, tier.Stamp(end.AddTicks(-1))));
        }
        if (wanted.Count == 0) return;
        var present = Present(node, metric, tier);
        foreach (var group in wanted.GroupBy(w => ChunkStart(tier.Chunk, w.At)))
        {
            if (!present.Contains(ChunkName(tier.Chunk, group.Key))) continue;
            var chunk = Snapshot(node, metric, tier, group.Key);
            if (chunk is null) continue;
            var lo = Math.Max(0, group.Min(w => chunk.SlotOf(w.At)) - back);
            var hi = group.Max(w => chunk.SlotOf(w.At));
            if (hi < 0) continue;
            var window = chunk.Read(lo, (int)(hi - lo + 1));
            foreach (var (step, when) in group)
            {
                var slot = chunk.SlotOf(when) - lo;
                for (var b = Math.Min(slot, window.Length - 1); b >= 0 && slot - b <= back; b--)
                    if (!double.IsNaN(window[b])) { values[step] = window[b]; break; }
            }
        }
    }

    /// <summary>The readings a series holds in [from.</summary>
    public List<(DateTime At, double Value)> Readings(string node, string metric, DateTime fromUtc, DateTime toUtc, int intervalSeconds)
    {
        var found = Read(Tiers.FirstOrDefault(t => t.IntervalSeconds == intervalSeconds) ?? Raw);
        // A coarser tier is filled by roll-ups; until one has run, the readings are only in the finest.
        if (found.Count == 0 && utcDays is not null && metric != EnergyPeriod.Metric && intervalSeconds == utcDays.IntervalSeconds) found = Read(utcDays);
        return found.Count > 0 || Tiers.All(t => t.IntervalSeconds != intervalSeconds) ? found : Read(Raw);

        List<(DateTime, double)> Read(SeriesTier tier) => Points(node, metric, tier, fromUtc, toUtc);
    }

    /// <summary>The readings one tier holds in [from, to).</summary>
    internal List<(DateTime At, double Value)> Points(string node, string metric, SeriesTier tier, DateTime fromUtc, DateTime toUtc)
        => Points(FolderFor(node, metric), tier, fromUtc, toUtc);

    internal List<(DateTime At, double Value)> Points(string series, SeriesTier tier, DateTime fromUtc, DateTime toUtc)
    {
        var points = new List<(DateTime, double)>();
        var (from, to) = (tier.Stamp(fromUtc), tier.Stamp(toUtc.AddTicks(-1)));
        for (var chunkAt = ChunkStart(tier.Chunk, from); chunkAt <= to; chunkAt = Next(tier.Chunk, chunkAt))
        {
            var chunk = Snapshot(series, tier, chunkAt);
            if (chunk is null) continue;
            var first = Math.Max(0, chunk.SlotOf(from));
            var last = Math.Min(chunk.Slots() - 1, chunk.SlotOf(to));
            if (last < first) continue;
            var window = chunk.Read(first, (int)(last - first + 1));
            for (var i = 0; i < window.Length; i++)
                if (!double.IsNaN(window[i])) points.Add((tier.At(chunk.TimeOf(first + i)), window[i]));
        }
        return points;
    }

    /// <summary>The finest of raw, minute and hour still kept at a moment.</summary>
    internal SeriesTier FinestFor(DateTime utc, DateTime nowUtc)
        => Tiers.Take(3).FirstOrDefault(t => t.On && utc >= nowUtc.AddDays(-t.KeepDays)) ?? Tiers.Take(3).Last(t => t.On);

    internal IEnumerable<SeriesTier> CoarserFrom(SeriesTier tier) => Tiers.Take(3).SkipWhile(t => t != tier).Where(t => t.On);

    /// <summary>When a series' first file finer than a day begins, or null when it has none.</summary>
    internal DateTime? FirstReading(string series)
        => Tiers.Take(3).Select(t => ChunksIn(series, t).Order(StringComparer.Ordinal).FirstOrDefault() is { } name
            && DateTime.TryParseExact(name + "0101"[..(8 - name.Length)], "yyyyMMdd",
                System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var at)
            ? at : (DateTime?)null).Min();

    /// <summary>The stretches of [from, to) the tier stored at `intervalSeconds` holds nothing for; empty when it is complete.</summary>
    public List<(DateTime From, DateTime To)> Missing(string node, string metric, DateTime fromUtc, DateTime toUtc, int intervalSeconds,
                                                      int minimumRawGap = 3, int mergeWithin = 30)
    {
        var tier = Tiers.FirstOrDefault(t => t.IntervalSeconds == intervalSeconds);
        if (tier is null) return [(fromUtc, toUtc)];
        var shortest = tier == Raw ? Math.Max(1, minimumRawGap) : 1;
        var joinGap = TimeSpan.FromSeconds((double)tier.IntervalSeconds * Math.Max(0, mergeWithin));
        var runs = new List<(DateTime From, DateTime To)>();
        var (asked, until) = (fromUtc, toUtc);
        if (tier.Days is not null) (fromUtc, toUtc) = (tier.Stamp(fromUtc), tier.Stamp(toUtc.AddTicks(-1)).AddDays(1));
        void Add(DateTime from, DateTime to)
        {
            if (to <= from) return;
            if (runs.Count > 0 && from - runs[^1].To <= joinGap) runs[^1] = (runs[^1].From, to);
            else runs.Add((from, to));
        }

        for (var chunkAt = ChunkStart(tier.Chunk, fromUtc); chunkAt < toUtc; chunkAt = Next(tier.Chunk, chunkAt))
        {
            var start = chunkAt < fromUtc ? fromUtc : chunkAt;
            var end = Next(tier.Chunk, chunkAt) < toUtc ? Next(tier.Chunk, chunkAt) : toUtc;
            var chunk = ExistingChunk(node, metric, tier, chunkAt);
            if (chunk is null) { Add(start, end); continue; }
            var first = chunk.SlotOf(start);
            var count = (int)Math.Ceiling((end - chunk.TimeOf(first)).TotalSeconds / tier.IntervalSeconds);
            var values = chunk.Read(first, count);
            for (var i = 0; i < values.Length;)
            {
                if (!double.IsNaN(values[i])) { i++; continue; }
                var run = i;
                while (i < values.Length && double.IsNaN(values[i])) i++;
                if (i - run < shortest) continue;
                var gapFrom = chunk.TimeOf(first + run);
                var gapTo = chunk.TimeOf(first + i);
                Add(gapFrom < start ? start : gapFrom, gapTo > end ? end : gapTo);
            }
        }
        if (tier.Days is not null)
            runs = [.. runs.Select(run => (From: tier.At(run.From), To: tier.At(run.To)))
                           .Select(run => (run.From < asked ? asked : run.From, run.To > until ? until : run.To))];
        return runs;
    }

    // --- Renaming -----------------------------------------------------------------------------------

    /// <summary>Move each node's series to its new id. Where the new id already holds a reading, that reading is kept. Returns the series moved.</summary>
    public int Rename(IReadOnlyList<(string From, string To)> nodes, IEnumerable<string> metrics)
    {
        var moved = 0;
        var metricList = metrics.Distinct().ToList();
        lock (gate)
        {
            Summaries.Invalidate();
            // Staged first, so a swap of two ids does not merge one into the other.
            var staged = new List<(string Dir, string To)>();
            foreach (var (from, to) in nodes)
            {
                if (string.IsNullOrWhiteSpace(from) || string.IsNullOrWhiteSpace(to) || from == to) continue;
                foreach (var metric in metricList)
                {
                    var src = Path.Combine(Root, FolderFor(from, metric));
                    if (!Directory.Exists(src)) continue;
                    var stage = Path.Combine(Root, $".rename.{staged.Count}.{FolderFor(from, metric)}");
                    Directory.Move(src, stage);
                    staged.Add((stage, Path.Combine(Root, FolderFor(to, metric))));
                }
            }
            foreach (var (dir, to) in staged)
            {
                MergeInto(dir, to);
                moved++;
            }
            foreach (var (from, to) in nodes)
                foreach (var metric in metricList)
                {
                    Stats.Reset(from, metric);
                    Stats.Reset(to, metric);
                }
            recent.Clear();
        }
        return moved;
    }

    private static void MergeInto(string src, string dst)
    {
        if (!Directory.Exists(dst)) { Directory.Move(src, dst); return; }
        foreach (var file in Directory.GetFiles(src, "*.rts", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(src, file);
            if (EnergySummaryStore.Holds(relative)) continue;
            var target = Path.Combine(dst, relative);
            if (!File.Exists(target))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                File.Move(file, target);
                continue;
            }
            var from = SeriesFile.Open(file);
            var into = SeriesFile.Open(target);
            if (from is null || into is null) continue;
            var values = from.Read(0, (int)Math.Min(from.Slots(), int.MaxValue));
            into.WriteGaps(values.Select((v, i) => ((long)i, v)).Where(r => !double.IsNaN(r.v)));
        }
        Directory.Delete(src, true);
    }

    // --- Keeping it small ----------------------------------------------------------------------------

    /// <summary>Every series the store holds, as (node, metric) cannot be recovered from a folder name.</summary>
    public IReadOnlyList<string> Folders()
    {
        try
        {
            return Directory.Exists(Root)
                ? Directory.GetDirectories(Root).Select(d => Path.GetFileName(d) ?? "").Where(n => n.Length > 0 && n != AskedFolder).ToList()
                : [];
        }
        catch (IOException) { return []; }
    }

    /// <summary>The oldest reading any series holds, at the finest time known for it, or null when the store is empty.</summary>
    public DateTime? Oldest()
    {
        DateTime? oldest = null;
        foreach (var tier in Stored)
        {
            var inTier = OldestIn(tier);
            // A coarser bucket starts before the reading it holds.
            if (inTier is { } t && (oldest is null || t.AddSeconds(tier.IntervalSeconds) <= oldest)) oldest = t;
        }
        return oldest;
    }

    private IEnumerable<SeriesTier> Stored => utcDays is null ? Tiers : Tiers.Append(utcDays);

    private DateTime? OldestIn(SeriesTier tier)
    {
        // The earliest chunk of each series, by name, then its first reading.
        var chunks = Folders().Select(f => Path.Combine(Root, f, tier.Folder))
            .Where(Directory.Exists)
            .Select(d => Directory.GetFiles(d, "*.rts").Order(StringComparer.Ordinal).FirstOrDefault())
            .OfType<string>();
        return OldestOf(tier, chunks);
    }

    private static DateTime? OldestOf(SeriesTier tier, IEnumerable<string> firstChunks)
    {
        DateTime? oldest = null;
        // Later chunks are not opened once an earlier one has a reading.
        foreach (var path in firstChunks.OrderBy(Path.GetFileName, StringComparer.Ordinal))
        {
            var chunk = SeriesFile.Open(path);
            if (chunk is null || (oldest is not null && chunk.Start >= oldest)) continue;
            var values = chunk.Read(0, (int)Math.Min(chunk.Slots(), int.MaxValue));
            var first = Array.FindIndex(values, v => !double.IsNaN(v));
            if (first >= 0 && (oldest is null || chunk.TimeOf(first) < oldest)) oldest = chunk.TimeOf(first);
        }
        return oldest is { } at ? tier.At(at) : null;
    }

    private const string AskedFolder = ".asked";

    /// <summary>What can be cleared, and but for raw readings rebuilt.</summary>
    public static readonly IReadOnlyList<string> Sets = ["raw", "minute", "hour", "day", "week", "month", "year"];

    /// <summary>Every summary at once, for a rebuild.</summary>
    public const string AllSummaries = "summaries";

    public static bool CanClear(string set) => Sets.Contains(set);
    public static bool CanRebuild(string set) => set == AllSummaries || (set != "raw" && Sets.Contains(set));

    /// <summary>What has been asked for and not finished, as clear.hour or rebuild.month. The process that writes the store picks it up.</summary>
    public IReadOnlyList<string> Asked()
    {
        var dir = Path.Combine(Root, AskedFolder);
        try { return Directory.Exists(dir) ? [.. Directory.GetFiles(dir).Select(f => Path.GetFileName(f)!).Order(StringComparer.Ordinal)] : []; }
        catch (IOException) { return []; }
        catch (UnauthorizedAccessException) { return []; }
    }

    public void AskClear(string set) => Ask("clear", set, CanClear(set));
    public void AskRebuild(string set = AllSummaries) => Ask("rebuild", set, CanRebuild(set));

    private void Ask(string action, string set, bool allowed)
    {
        if (!allowed) throw new ArgumentException($"Cannot {action} \"{set}\".", nameof(set));
        Directory.CreateDirectory(Path.Combine(Root, AskedFolder));
        File.WriteAllText(Path.Combine(Root, AskedFolder, $"{action}.{set}"), "");
    }

    /// <summary>Clear and rebuild what was asked for. Returns what was done.</summary>
    public IReadOnlyList<string> DoAsked(DateTime nowUtc)
    {
        // Clears sort before rebuilds.
        var asked = Asked();
        foreach (var name in asked)
            try
            {
                if (name.StartsWith("clear.", StringComparison.Ordinal) && name[6..] is var gone && CanClear(gone)) Clear(gone, nowUtc);
                else if (name.StartsWith("rebuild.", StringComparison.Ordinal) && name[8..] is var again && CanRebuild(again)) Rebuild(again, nowUtc);
            }
            // Not tried again: it would be repeated on every sweep.
            finally { File.Delete(Path.Combine(Root, AskedFolder, name)); }
        return asked;
    }

    private static EnergySpan? SpanOf(string set) => set switch { "week" => EnergySpan.Week, "month" => EnergySpan.Month, "year" => EnergySpan.Year, _ => null };

    private void Clear(string set, DateTime nowUtc)
    {
        if (SpanOf(set) is { } span)
        {
            Stats.Clear(span);
            Summaries.Clear(span, Folders());
            return;
        }
        foreach (var series in Folders())
            foreach (var tier in Stored.Where(t => t.Name == set))
            {
                var dir = Path.Combine(Root, series, tier.Folder);
                if (!Directory.Exists(dir)) continue;
                foreach (var file in Directory.GetFiles(dir, "*.rts"))
                    lock (gate) File.Delete(file);
            }
        recent.Clear();
        if (set != "day") return;
        Stats.Clear(null);
        Summaries.Invalidate();
        foreach (var series in Folders()) RollupDays(series, nowUtc, int.MaxValue);
    }

    private void Rebuild(string set, DateTime nowUtc)
    {
        if (set is "minute" or "hour")
        {
            var coarse = Tiers.First(t => t.Name == set);
            if (!coarse.On) return;
            foreach (var series in Folders()) FillGaps(series, Tiers[Tiers.ToList().IndexOf(coarse) - 1], coarse, nowUtc);
            return;
        }
        if (set == "day")
            foreach (var series in Folders()) RollupDays(series, nowUtc, int.MaxValue);
        Stats.Forget(nowUtc, set == AllSummaries ? null : [SpanOf(set)]);
        Summaries.Invalidate();
    }

    // What the coarser tier lacks and the finer one still holds; what is stored is never replaced.
    private void FillGaps(string series, SeriesTier fine, SeriesTier coarse, DateTime nowUtc)
    {
        var found = new SortedDictionary<DateTime, double>();
        foreach (var name in ChunksIn(series, fine).Order(StringComparer.Ordinal))
        {
            if (SeriesFile.Open(Path.Combine(Root, series, fine.Folder, $"{name}.rts")) is not { } chunk) continue;
            var values = chunk.Read(0, (int)chunk.Slots());
            for (var i = 0; i < values.Length; i++)
                if (!double.IsNaN(values[i]) && coarse.BucketEnd(chunk.TimeOf(i)) <= nowUtc) found[coarse.BucketStart(chunk.TimeOf(i))] = values[i];
        }
        foreach (var group in found.GroupBy(f => ChunkStart(coarse.Chunk, f.Key)))
            lock (gate)
            {
                var chunk = Chunk(series, coarse, group.Key);
                chunk.WriteGaps(group.Select(f => (chunk.SlotOf(f.Key), f.Value)));
            }
    }

    /// <summary>What each resolution and summary holds. Reads every summary file.</summary>
    public StoredHistory Measure(DateTime nowUtc)
    {
        var folders = Folders();
        var tiers = new List<StoredTier>();
        foreach (var name in Stored.GroupBy(t => t.Name))
        {
            int series = 0, files = 0;
            long records = 0, bytes = 0;
            DateTime? oldest = null;
            var held = new HashSet<string>();
            foreach (var tier in name)
            {
                var first = new List<string>();
                foreach (var folder in folders)
                {
                    var dir = new DirectoryInfo(Path.Combine(Root, folder, tier.Folder));
                    if (!dir.Exists) continue;
                    var found = dir.GetFiles("*.rts");
                    if (found.Length == 0) continue;
                    if (held.Add(folder)) series++;
                    files += found.Length;
                    bytes += found.Sum(f => f.Length);
                    records += found.Sum(f => Math.Max(0, f.Length - SeriesFile.HeaderBytes) / SeriesFile.SlotBytes);
                    first.Add(found.MinBy(f => f.Name, StringComparer.Ordinal)!.FullName);
                }
                if (OldestOf(tier, first) is { } at && (oldest is null || at < oldest)) oldest = at;
            }
            tiers.Add(new(name.Key, series, files, records, bytes, oldest, name.First().KeepDays));
        }

        var stats = Stats.Measure(folders, nowUtc);
        var energy = Summaries.Measure(folders);
        tiers.Add(stats.Tiers[0]);
        for (var i = 0; i < EnergySpans.All.Count; i++)
        {
            var (a, b) = (stats.Tiers[i + 1], energy[i]);
            tiers.Add(a with
            {
                Series = a.Series + b.Series, Files = a.Files + b.Files, Records = a.Records + b.Records, Bytes = a.Bytes + b.Bytes,
                Oldest = a.Oldest is null || b.Oldest < a.Oldest ? b.Oldest : a.Oldest,
            });
        }
        return new(tiers, stats.Due, stats.UpToDate, Summaries.Current()?.Through, nowUtc);
    }

    /// <summary>Is a series still being recorded: has it raw readings from the last few minutes, and from an earlier day?</summary>
    internal bool Recording(string folder, DateTime nowUtc)
    {
        var today = ChunkName(Raw.Chunk, nowUtc);
        try
        {
            var names = Directory.EnumerateFiles(Path.Combine(Root, folder, Raw.Folder), "*.rts").Select(Path.GetFileNameWithoutExtension).ToList();
            return names.Contains(today) && File.GetLastWriteTimeUtc(Path.Combine(Root, folder, Raw.Folder, $"{today}.rts")) > nowUtc.AddMinutes(-15)
                && names.Any(n => string.CompareOrdinal(n, today) < 0);
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    /// <summary>Fill the coarser tiers from the finer ones, for the recent buckets only.</summary>
    public void Rollup(string node, string metric, DateTime nowUtc, int? buckets = null)
    {
        lock (gate)
        for (var i = 1; i < Tiers.Count; i++)
        {
            var coarse = Tiers[i];
            if (!coarse.On) continue;
            if (coarse == Day) { RollupDays(node, metric, nowUtc, buckets); continue; }
            var fine = Tiers[i - 1];
            var writes = new List<(DateTime At, double Value)>();
            // Only the recent buckets, and fewer of them the coarser the tier.
            var recent = buckets ?? (coarse.IntervalSeconds <= 60 ? 180 : 48);
            for (var back = recent; back >= 1; back--)
            {
                // Only buckets that have finished: one still filling would be stored as whatever it held.
                var end = Floor(nowUtc, coarse.IntervalSeconds).AddSeconds(-(long)(back - 1) * coarse.IntervalSeconds);
                if (end > nowUtc) continue;
                var value = LastIn(node, metric, fine, end.AddSeconds(-coarse.IntervalSeconds), end);
                if (!double.IsNaN(value)) writes.Add((end.AddSeconds(-coarse.IntervalSeconds), value));
            }
            foreach (var group in writes.GroupBy(w => ChunkStart(coarse.Chunk, w.At)))
            {
                var chunk = Chunk(node, metric, coarse, group.Key);
                chunk.WriteMany(group.Select(w => (chunk.SlotOf(w.At), w.Value)));
            }
        }
    }

    /// <summary>Fill the day tier: the last few days, or every day the finer tier holds when `days` covers them or the series has none yet.</summary>
    public void RollupDays(string node, string metric, DateTime nowUtc, int? days = null) => RollupDays(FolderFor(node, metric), nowUtc, days);

    private void RollupDays(string series, DateTime nowUtc, int? days)
    {
        if (!Day.On) return;
        lock (gate)
        {
            var fine = Tiers[2].On && Day.Days!.OnTheHour(nowUtc) ? Tiers[2] : Tiers[1];
            var back = days ?? (ChunksIn(series, Day).Count > 0 ? 3 : int.MaxValue);
            var from = back < fine.KeepDays ? Day.BucketStart(nowUtc.AddDays(-back)) : nowUtc.AddDays(-fine.KeepDays);
            var found = new SortedDictionary<DateTime, double>();
            foreach (var chunkName in ChunksIn(series, fine).Order(StringComparer.Ordinal))
            {
                var chunk = SeriesFile.Open(Path.Combine(Root, series, fine.Folder, $"{chunkName}.rts"));
                if (chunk is null || Next(fine.Chunk, chunk.Start) <= from) continue;
                var first = Math.Max(0, chunk.SlotOf(from));
                var values = chunk.Read(first, (int)Math.Max(0, chunk.Slots() - first));
                for (var i = 0; i < values.Length; i++)
                {
                    if (double.IsNaN(values[i])) continue;
                    var at = chunk.TimeOf(first + i);
                    var end = Day.BucketEnd(at);
                    if (end <= nowUtc && end - at <= DayEnd) found[Day.Stamp(at)] = values[i];
                }
            }
            foreach (var group in found.GroupBy(f => ChunkStart(Day.Chunk, f.Key)))
            {
                var chunk = Chunk(series, Day, group.Key);
                chunk.WriteMany(group.Select(f => (chunk.SlotOf(f.Key), f.Value)));
            }
            recent.Forget(series);
        }
    }

    /// <summary>The first year the day tier holds a file for, or null.</summary>
    public int? FirstDayYear(string node, string metric)
        => ChunksIn(node, metric, Day).Select(n => int.TryParse(n, out var y) ? y : (int?)null).Min();

    /// <summary>The last reading a tier holds in [from, to), or NaN when it holds none.</summary>
    private double LastIn(string node, string metric, SeriesTier tier, DateTime from, DateTime to)
    {
        var value = double.NaN;
        for (var chunkAt = ChunkStart(tier.Chunk, from); chunkAt < to; chunkAt = Next(tier.Chunk, chunkAt))
        {
            var chunk = ExistingChunk(node, metric, tier, chunkAt);
            if (chunk is null) continue;
            var first = Math.Max(0, chunk.SlotOf(from));
            var end = chunk.SlotOf(to.AddSeconds(-1));
            if (end < first) continue;
            var window = chunk.Read(first, (int)(end - first + 1));
            for (var i = window.Length - 1; i >= 0; i--)
                if (!double.IsNaN(window[i])) { value = window[i]; break; }
        }
        return value;
    }

    private static DateTime Next(ChunkSpan span, DateTime at) => span switch
    {
        ChunkSpan.Day => at.AddDays(1),
        ChunkSpan.Month => at.AddMonths(1),
        _ => at.AddYears(1),
    };

    private static DateTime Floor(DateTime at, int seconds)
    {
        var ticks = TimeSpan.FromSeconds(seconds).Ticks;
        return new DateTime(at.Ticks - at.Ticks % ticks, DateTimeKind.Utc);
    }

    /// <summary>Delete the chunks a tier no longer keeps.</summary>
    public int Trim(DateTime nowUtc)
    {
        var gone = 0;
        foreach (var folder in Folders())
            foreach (var tier in Stored)
            {
                var dir = Path.Combine(Root, folder, tier.Folder);
                if (!Directory.Exists(dir)) continue;
                foreach (var file in Directory.GetFiles(dir, "*.rts"))
                {
                    var chunk = SeriesFile.Open(file);
                    if (chunk is null) continue;
                    var ends = Next(tier.Chunk, chunk.Start);
                    if (tier.On && ends >= nowUtc.AddDays(-tier.KeepDays)) continue;
                    try { lock (gate) File.Delete(file); gone++; }
                    catch (IOException) { /* in use: the next sweep gets it */ }
                }
            }
        if (gone > 0) recent.Clear();
        return gone;
    }
}
