using System.Collections.Concurrent;
using rPDU2MQTT.Core.Flow;

namespace rPDU2MQTT.Core.History;

/// <summary>Min, max, average, last and p90 of each series per day, week, month and year: one file per series per year.</summary>
public sealed class ReadingStatsStore
{
    // Min, when, max, when, average, last, p90, seconds covered. Covered is 0 where there was nothing to read, and empty until worked out.
    private const int Fields = 8;
    private const int Covered = 7;
    private const int Weeks = 366, Months = Weeks + 53, Year = Months + 12;

    private readonly LocalSeriesStore store;
    private readonly LocalDays days;
    private readonly string folder;
    private readonly SummaryKeep keep;
    // The last day worked out for each series.
    private readonly ConcurrentDictionary<string, DateOnly> done = new();

    internal ReadingStatsStore(LocalSeriesStore store, LocalDays days, SummaryKeep keep)
    {
        this.keep = keep;
        this.store = store;
        this.days = days;
        folder = "stats" + days.Folder["day".Length..];
    }

    /// <summary>Is <paramref name="metric"/> a reading rather than a running total?</summary>
    public static bool Holds(string metric) => FlowUnits.Epoch(metric) == "instant";

    private string Directory(string node, string metric) => Path.Combine(store.Root, LocalSeriesStore.FolderFor(node, metric), folder);
    private static readonly EnergySpan?[] Spans = [null, EnergySpan.Week, EnergySpan.Month, EnergySpan.Year];
    private static (int First, int Count) Range(EnergySpan? span) => span switch
    {
        null => (0, Weeks),
        EnergySpan.Week => (Weeks, Months - Weeks),
        EnergySpan.Month => (Months, Year - Months),
        _ => (Year, 1),
    };

    private string PathFor(string series, int year) => Path.Combine(store.Root, series, folder, $"{year:0000}.rts");

    private DateOnly DayOf(DateTime utc) => DateOnly.FromDateTime(days.Stamp(utc));
    private DateTime StartOf(DateOnly day) => days.Start(DateTime.SpecifyKind(day.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc));

    private static int Slot(EnergySpan? span, DateOnly start) => span switch
    {
        null => start.DayOfYear - 1,
        EnergySpan.Week => Weeks + (start.DayOfYear - 1) / 7,
        EnergySpan.Month => Months + start.Month - 1,
        _ => Year,
    };

    private static ReadingStats? Decode(double[] file, int slot)
    {
        var at = slot * Fields;
        if (at + Fields > file.Length || !(file[at + Covered] > 0)) return null;
        return new(file[at], DateTime.UnixEpoch.AddSeconds(file[at + 1]), file[at + 2], DateTime.UnixEpoch.AddSeconds(file[at + 3]), file[at + 4], file[at + 5], file[at + Covered]) { P90 = file[at + 6] };
    }

    private static bool Known(double[] file, int slot) => (slot + 1) * Fields <= file.Length && !double.IsNaN(file[slot * Fields + Covered]);

    private static IEnumerable<(long, double)> Encode(int slot, ReadingStats? stats)
    {
        long at = slot * Fields;
        if (stats is null) return [(at + Covered, 0)];
        return [(at, stats.Min), (at + 1, (stats.MinAt - DateTime.UnixEpoch).TotalSeconds), (at + 2, stats.Max), (at + 3, (stats.MaxAt - DateTime.UnixEpoch).TotalSeconds),
                (at + 4, stats.Avg), (at + 5, stats.Last), (at + 6, stats.P90), (at + Covered, stats.CoveredSeconds)];
    }

    /// <summary>Work out the finished days a series lacks, then the weeks, months and years they complete. Returns the days added.</summary>
    public int Fill(string node, string metric, DateTime nowUtc) => Holds(metric) ? Fill(LocalSeriesStore.FolderFor(node, metric), nowUtc) : 0;

    // The metric ends a folder's name, but for a name too long to keep whole.
    private static readonly string[] Endings = [.. FlowUnits.Metrics.Where(Holds).Select(m => $"_{m}")];
    internal static bool HoldsFolder(string series) => Endings.Any(e => Path.GetFileNameWithoutExtension(series).EndsWith(e, StringComparison.OrdinalIgnoreCase));

    /// <summary>Work out what the series in a folder lacks, also for one no longer recorded.</summary>
    internal int Fill(string series, DateTime nowUtc)
    {
        var last = DayOf(nowUtc).AddDays(-1);
        if (done.TryGetValue(series, out var upTo) && upTo >= last) return 0;
        Drop(Path.Combine(store.Root, series, folder), DayOf(nowUtc));
        var stored = FirstStored(series);
        var began = store.FirstReading(series) ?? nowUtc;
        if (DayOf(stored < began ? stored.Value : began) > last) return 0;

        var files = new Dictionary<int, double[]>();
        double[] Of(int year) => files.TryGetValue(year, out var f) ? f : files[year] = SeriesFile.Load(PathFor(series, year));
        var writes = new Dictionary<int, List<(long, double)>>();
        void Put(DateOnly start, EnergySpan? span, ReadingStats? stats)
            => (writes.TryGetValue(start.Year, out var list) ? list : writes[start.Year] = []).AddRange(Encode(Slot(span, start), stats));

        bool Keeps(EnergySpan? span, DateOnly start) => keep.Keeps(span, start.Year, last.AddDays(1));
        // A day that is not kept is still worked out for a longer period that needs it.
        bool Needed(DateOnly day) => Keeps(null, day) || EnergySpans.All.Any(s => EnergySpans.StartOf(s, day) is var start
            && Keeps(s, start) && EnergySpans.Next(s, start).AddDays(-1) <= last && !Known(Of(start.Year), Slot(s, start)));
        var missing = new List<DateOnly>();
        for (var day = DayOf(began); day <= last; day = day.AddDays(1))
            if (!Known(Of(day.Year), Slot(null, day)) && Needed(day)) missing.Add(day);
        var found = new Dictionary<DateOnly, ReadingStats?>();
        for (var i = 0; i < missing.Count;)
        {
            // A month at a time, all from one resolution.
            var tier = store.FinestFor(StartOf(missing[i]), nowUtc);
            var j = i;
            while (j + 1 < missing.Count && missing[j + 1].DayNumber - missing[i].DayNumber < 31 && missing[j + 1] == missing[j].AddDays(1)
                   && store.FinestFor(StartOf(missing[j + 1]), nowUtc) == tier) j++;
            var points = store.Points(series, tier, StartOf(missing[i]), StartOf(missing[j].AddDays(1))).ToLookup(p => DayOf(p.At));
            for (; i <= j; i++)
                found[missing[i]] = points.Contains(missing[i])
                    ? Work(points[missing[i]], tier.IntervalSeconds)
                    : Compute(series, StartOf(missing[i]), StartOf(missing[i].AddDays(1)), nowUtc);
        }
        foreach (var (day, stats) in found.Where(f => Keeps(null, f.Key))) Put(day, null, stats);

        ReadingStats? Day(DateOnly day) => found.TryGetValue(day, out var s) ? s : Decode(Of(day.Year), Slot(null, day));
        foreach (var span in EnergySpans.All)
            for (var start = EnergySpans.StartOf(span, DayOf(stored < began ? stored.Value : began)); EnergySpans.Next(span, start).AddDays(-1) <= last; start = EnergySpans.Next(span, start))
            {
                var next = EnergySpans.Next(span, start);
                if (!Keeps(span, start)) continue;
                if (Known(Of(start.Year), Slot(span, start))) continue;
                var stats = ReadingStats.Merge(Parts(span, start, next, Of, Day));
                Put(start, span, stats is null ? null : stats with { P90 = P90(series, StartOf(start), StartOf(next), nowUtc) });
            }

        foreach (var (year, slots) in writes)
            SeriesFile.Create(PathFor(series, year), 1, new DateTime(year, 1, 1, 0, 0, 0, DateTimeKind.Utc)).WriteMany(slots);
        done[series] = last;
        return missing.Count;
    }

    // The days of a period, or a stored month or week in it that covers as much: its days may since have been worked out again from fewer readings.
    private static IEnumerable<ReadingStats> Parts(EnergySpan of, DateOnly from, DateOnly to, Func<int, double[]> file, Func<DateOnly, ReadingStats?> day)
    {
        for (var at = from; at < to;)
        {
            var whole = EnergySpans.All.Reverse().Where(s => s < of && EnergySpans.StartOf(s, at) == at && EnergySpans.Next(s, at) <= to)
                .Select(s => (Next: EnergySpans.Next(s, at), Stats: Decode(file(at.Year), Slot(s, at))))
                .FirstOrDefault(s => s.Stats is { } held && held.CoveredSeconds >= Each(at, s.Next).Sum(d => day(d)?.CoveredSeconds ?? 0) * 0.95);
            if ((whole.Stats ?? day(at)) is { } part) yield return part;
            at = whole.Stats is null ? at.AddDays(1) : whole.Next;
        }
    }

    private static IEnumerable<DateOnly> Each(DateOnly from, DateOnly to)
    {
        for (var day = from; day < to; day = day.AddDays(1)) yield return day;
    }

    private static ReadingStats? Work(IEnumerable<(DateTime At, double Value)> points, int intervalSeconds)
    {
        double min = double.PositiveInfinity, max = double.NegativeInfinity, sum = 0, last = 0;
        DateTime minAt = default, maxAt = default;
        var values = new List<double>();
        foreach (var (at, value) in points)
        {
            if (value < min) (min, minAt) = (value, at);
            if (value > max) (max, maxAt) = (value, at);
            sum += value;
            last = value;
            values.Add(value);
        }
        return values.Count == 0 ? null : new(min, minAt, max, maxAt, sum / values.Count, last, (double)values.Count * intervalSeconds)
        {
            P90 = ReadingStats.NinetiethPercentile(values),
        };
    }

    private ReadingStats? Compute(string series, DateTime from, DateTime to, DateTime nowUtc)
        => store.CoarserFrom(store.FinestFor(from, nowUtc))
            .Select(tier => Work(store.Points(series, tier, from, to), tier.IntervalSeconds)).FirstOrDefault(s => s is not null);

    /// <summary>The p90 over [from, to), from readings no finer than its length needs.</summary>
    private double P90(string series, DateTime from, DateTime to, DateTime nowUtc)
    {
        var finest = store.FinestFor(from, nowUtc);
        var length = (to - from).TotalDays;
        var enough = store.Tiers[length <= 2 ? 0 : length <= 35 ? 1 : 2];
        foreach (var tier in store.CoarserFrom(finest.IntervalSeconds > enough.IntervalSeconds ? finest : enough))
            if (store.Points(series, tier, from, to) is { Count: > 0 } points)
                return ReadingStats.NinetiethPercentile([.. points.Select(p => p.Value)]);
        return double.NaN;
    }

    /// <summary>A series' stats over each [from, to), oldest first. A p90 over several periods is only worked out when asked for.</summary>
    public IReadOnlyList<ReadingStats?> Read(string node, string metric, IReadOnlyList<(DateTime From, DateTime To)> ranges, bool p90, DateTime nowUtc)
    {
        var series = LocalSeriesStore.FolderFor(node, metric);
        if (ranges.Count > 1 && ranges.All(r => r.To - r.From < TimeSpan.FromHours(23))) return WithinDays(series, ranges, nowUtc);
        var read = Reader(series, nowUtc);
        return [.. ranges.Select(r => read(r.From, r.To) is not { } s ? null
            : p90 && double.IsNaN(s.P90) ? s with { P90 = P90(series, r.From, r.To < nowUtc ? r.To : nowUtc, nowUtc) } : s)];
    }

    // Short stretches: the readings of all of them are read together, from the finest tier kept.
    private ReadingStats?[] WithinDays(string series, IReadOnlyList<(DateTime From, DateTime To)> ranges, DateTime nowUtc)
    {
        var found = new ReadingStats?[ranges.Count];
        for (var i = 0; i < ranges.Count;)
        {
            var finest = store.FinestFor(ranges[i].From, nowUtc);
            var j = i;
            while (j + 1 < ranges.Count && store.FinestFor(ranges[j + 1].From, nowUtc) == finest) j++;
            foreach (var tier in store.CoarserFrom(finest))
            {
                var points = store.Points(series, tier, ranges[i].From, ranges[j].To);
                var at = 0;
                for (var k = i; k <= j; k++)
                {
                    while (at < points.Count && points[at].At < ranges[k].From) at++;
                    var first = at;
                    while (at < points.Count && points[at].At < ranges[k].To) at++;
                    found[k] ??= Work(points.GetRange(first, at - first), tier.IntervalSeconds);
                }
                if (found.AsSpan(i, j - i + 1).IndexOf((ReadingStats?)null) < 0) break;
            }
            i = j + 1;
        }
        return found;
    }

    // Stored stats for whole periods, readings for the rest.
    private Func<DateTime, DateTime, ReadingStats?> Reader(string series, DateTime nowUtc)
    {
        var files = new Dictionary<int, double[]>();
        double[] Of(int year) => files.TryGetValue(year, out var f) ? f : files[year] = SeriesFile.Load(PathFor(series, year));
        var began = store.FirstReading(series);
        var looked = false;

        return (from, to) =>
        {
            if (to > nowUtc) to = nowUtc;
            // Stored figures outlast the readings they came from.
            if ((began is null || from < began) && !looked)
            {
                looked = true;
                if (FirstStored(series) is { } stored && (began is null || stored < began)) began = stored;
            }
            if (began is not { } first || to <= first) return null;
            if (from < first) from = first;
            if (from >= to) return null;
            var parts = new List<ReadingStats?>();
            var today = DayOf(nowUtc);
            for (var at = from; at < to;)
            {
                var day = DayOf(at);
                var end = StartOf(day.AddDays(1));
                var span = at > StartOf(day) || day >= today ? null : EnergySpans.All.Reverse().Select(s => (EnergySpan?)s).FirstOrDefault(s =>
                    EnergySpans.StartOf(s!.Value, day) == day && StartOf(EnergySpans.Next(s.Value, day)) <= to && Known(Of(day.Year), Slot(s, day)));
                if (at > StartOf(day) || end > to || day >= today || (span is null && !Known(Of(day.Year), Slot(null, day))))
                {
                    var until = end < to ? end : to;
                    parts.Add(Compute(series, at, until, nowUtc));
                    at = until;
                    continue;
                }
                parts.Add(Decode(Of(day.Year), Slot(span, day)));
                at = span is { } whole ? StartOf(EnergySpans.Next(whole, day)) : end;
            }
            return ReadingStats.Merge(parts.OfType<ReadingStats>());
        };
    }

    /// <summary>Forget the days readings were changed on and the longer periods they fall in, or every longer period when null. <see cref="Fill"/> works them out again.</summary>
    internal void Reset(string node, string metric, IEnumerable<DateTime>? changed = null)
    {
        done.TryRemove(LocalSeriesStore.FolderFor(node, metric), out _);
        if (!Holds(metric)) return;
        var touched = changed?.Select(DayOf).ToHashSet();
        Clear(Directory(node, metric), (span, start, daysKnown) => touched is null
            ? span is not null && daysKnown
            : span is { } s ? touched.Any(d => EnergySpans.StartOf(s, d) == start) : touched.Contains(start));
    }

    private DateTime? FirstStored(string series)
    {
        var directory = Path.Combine(store.Root, series, folder);
        if (!System.IO.Directory.Exists(directory)) return null;
        foreach (var path in System.IO.Directory.GetFiles(directory, "*.rts").Order(StringComparer.Ordinal))
        {
            if (!int.TryParse(Path.GetFileNameWithoutExtension(path), out var year)) continue;
            var values = SeriesFile.Load(path);
            // Days first: a month's first day can be earlier than its first reading.
            foreach (var span in Spans)
                foreach (var start in Starts(span, year))
                    if (Decode(values, Slot(span, start)) is not null) return StartOf(start);
        }
        return null;
    }

    /// <summary>Forget the periods of these lengths, or of all, that the readings still kept replace without losing detail.</summary>
    internal void Forget(DateTime nowUtc, IReadOnlyList<EnergySpan?>? only = null)
    {
        foreach (var name in store.Folders().Where(HoldsFolder))
        {
            done.TryRemove(name, out _);
            Clear(Path.Combine(store.Root, name, folder), (span, start, daysKnown) => only?.Contains(span) != false
                && StartOf(start) >= nowUtc.AddDays(-store.Tiers[span switch { null => 0, EnergySpan.Year => 2, _ => 1 }].KeepDays) && (span is null || daysKnown),
                store.FirstReading(name));
        }
    }

    /// <summary>Clear every period of one length.</summary>
    internal void Clear(EnergySpan? only)
    {
        foreach (var name in store.Folders()) Clear(Path.Combine(store.Root, name, folder), (span, _, _) => span == only);
        done.Clear();
    }

    private void Clear(string directory, Func<EnergySpan?, DateOnly, bool, bool> forget, DateTime? began = null)
    {
        if (!System.IO.Directory.Exists(directory)) return;
        var files = System.IO.Directory.GetFiles(directory, "*.rts").Where(p => int.TryParse(Path.GetFileNameWithoutExtension(p), out _))
            .ToDictionary(p => int.Parse(Path.GetFileNameWithoutExtension(p)), p => (Path: p, Values: SeriesFile.Load(p)));
        bool DayKnown(DateOnly day) => files.TryGetValue(day.Year, out var f) && Known(f.Values, Slot(null, day));
        // Can a period be worked out again? One the first reading falls in begins there. Not when what is stored covers more than its parts do.
        bool Whole(EnergySpan span, DateOnly start, double[] values)
        {
            var next = EnergySpans.Next(span, start);
            var first = began is { } b && DayOf(b) is var day && day > start && day < next ? day : start;
            return Each(first, next).All(DayKnown)
                && values[Slot(span, start) * Fields + Covered] <= Parts(span, start, next, y => files.TryGetValue(y, out var f) ? f.Values : [],
                    d => files.TryGetValue(d.Year, out var f) ? Decode(f.Values, Slot(null, d)) : null).Sum(p => p.CoveredSeconds) * 1.05 + 60;
        }
        // Decided before anything is cleared: a week can reach into the next year.
        var clear = files.Select(f => (f.Value.Path, Slots: Spans.SelectMany(span => Starts(span, f.Key).Select(start => (span, start)))
            .Where(p => Known(f.Value.Values, Slot(p.span, p.start)) && forget(p.span, p.start, p.span is not { } s || Whole(s, p.start, f.Value.Values)))
            .Select(p => ((long)Slot(p.span, p.start) * Fields + Covered, double.NaN)).ToList())).ToList();
        foreach (var (path, slots) in clear)
            if (slots.Count > 0) SeriesFile.Open(path)?.WriteMany(slots);
    }

    // The first days of the periods beginning in a year.
    private static IEnumerable<DateOnly> Starts(EnergySpan? span, int year)
    {
        var start = span is { } s ? EnergySpans.StartOf(s, new DateOnly(year, 1, 1)) : new DateOnly(year, 1, 1);
        DateOnly After(DateOnly at) => span is { } p ? EnergySpans.Next(p, at) : at.AddDays(1);
        if (start.Year < year) start = After(start);
        for (; start.Year == year; start = After(start)) yield return start;
    }

    // Clear what is no longer kept, and delete a year with nothing left.
    private void Drop(string directory, DateOnly today)
    {
        if (!System.IO.Directory.Exists(directory)) return;
        foreach (var path in System.IO.Directory.GetFiles(directory, "*.rts"))
        {
            if (!int.TryParse(Path.GetFileNameWithoutExtension(path), out var year)) continue;
            var gone = Spans.Where(s => !keep.Keeps(s, year, today)).ToList();
            if (gone.Count == Spans.Length) { File.Delete(path); continue; }
            if (gone.Count == 0) continue;
            var values = SeriesFile.Load(path);
            var clear = gone.SelectMany(s => Enumerable.Range(Range(s).First, Range(s).Count)).Where(slot => Known(values, slot))
                .SelectMany(slot => Enumerable.Range(0, Fields).Select(f => ((long)slot * Fields + f, double.NaN))).ToList();
            if (clear.Count > 0) SeriesFile.Open(path)?.WriteMany(clear);
        }
    }

    /// <summary>What is stored per day, week, month and year, and how many of the series being recorded are filled up to yesterday.</summary>
    internal (IReadOnlyList<StoredTier> Tiers, int Due, int UpToDate) Measure(IReadOnlyList<string> folders, DateTime nowUtc)
    {
        var series = new int[4];
        var records = new long[4];
        var oldest = new DateOnly?[4];
        int files = 0, due = 0, upToDate = 0;
        var yesterday = DayOf(nowUtc).AddDays(-1);
        // The last finished period of the shortest summary kept.
        var shortest = Spans.Where(s => keep.Of(s) > 0).Select(s => ((EnergySpan? Span, DateOnly Start)?)(s,
            s is { } span ? EnergySpans.StartOf(span, EnergySpans.StartOf(span, yesterday.AddDays(1)).AddDays(-1)) : yesterday)).FirstOrDefault();
        foreach (var name in folders)
        {
            if (!HoldsFolder(name)) continue;
            var directory = Path.Combine(store.Root, name, folder);
            var found = System.IO.Directory.Exists(directory) ? System.IO.Directory.GetFiles(directory, "*.rts").Order(StringComparer.Ordinal).ToList() : [];
            var held = new bool[4];
            var filled = shortest is null || done.TryGetValue(name, out var upTo) && upTo >= yesterday;
            foreach (var path in found)
            {
                if (!int.TryParse(Path.GetFileNameWithoutExtension(path), out var year)) continue;
                files++;
                var values = SeriesFile.Load(path);
                if (shortest is { } at && year == at.Start.Year) filled |= Known(values, Slot(at.Span, at.Start));
                for (var i = 0; i < 4; i++)
                {
                    var starts = Starts(Spans[i], year).Where(d => Slot(Spans[i], d) is var s && Known(values, s) && values[s * Fields + Covered] > 0).ToList();
                    if (starts.Count == 0) continue;
                    held[i] = true;
                    records[i] += starts.Count;
                    if (oldest[i] is null || starts[0] < oldest[i]) oldest[i] = starts[0];
                }
            }
            for (var i = 0; i < 4; i++) if (held[i]) series[i]++;
            if (!store.Recording(name, nowUtc)) continue;
            due++;
            if (filled) upToDate++;
        }
        return ([.. Spans.Select((s, i) => new StoredTier(s?.ToString().ToLowerInvariant() ?? "daystats", series[i], i == 0 ? files : 0, records[i],
            records[i] * Fields * SeriesFile.SlotBytes, oldest[i] is { } first ? StartOf(first) : null, keep.Of(s)))], due, upToDate);
    }
}
