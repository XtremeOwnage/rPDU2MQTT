namespace rPDU2MQTT.Classes;

/// <summary>Whether a bound MQTT topic is still reporting.</summary>
internal enum SourceState { Reporting, Silent, Offline }

/// <summary>Tracks publish intervals and device status topics for the bound MQTT topics.</summary>
internal sealed class MqttSourceActivity
{
    internal const int MinSilenceSeconds = 60;
    private const int IntervalMultiplier = 3;
    private const int MinGaps = 10;
    private static readonly TimeSpan MinObserved = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan GapWindow = TimeSpan.FromHours(24);

    private sealed class Track
    {
        public required DateTime BoundUtc;
        public DateTime? LastUtc, LastLiveUtc, GapFromUtc, WindowUtc;
        public int Gaps;
        public TimeSpan Observed, Longest, PreviousLongest;
    }

    private readonly object gate = new();
    private readonly Dictionary<string, Track> tracks = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTime> offline = new(StringComparer.Ordinal);

    /// <summary>The status topics that may cover a topic, nearest first.</summary>
    internal static IEnumerable<string> StatusTopics(string topic)
    {
        var parts = topic.Split('/');
        var depth = parts.Length - 1;
        if (depth > 1 && parts[^1] == "state") depth--;
        for (; depth > 0; depth--)
        {
            var status = string.Join('/', parts, 0, depth) + "/status";
            if (status != topic) yield return status;
        }
    }

    /// <summary>Track exactly these topics.</summary>
    public void Bind(IReadOnlyCollection<string> topics, DateTime nowUtc)
    {
        lock (gate)
        {
            foreach (var topic in topics) tracks.TryAdd(topic, new Track { BoundUtc = nowUtc });
            var bound = topics.ToHashSet(StringComparer.Ordinal);
            foreach (var gone in tracks.Keys.Where(t => !bound.Contains(t)).ToList()) tracks.Remove(gone);
            var statuses = topics.SelectMany(StatusTopics).ToHashSet(StringComparer.Ordinal);
            foreach (var gone in offline.Keys.Where(t => !statuses.Contains(t)).ToList()) offline.Remove(gone);
        }
    }

    /// <summary>Apply a status message. True when the device has just gone offline.</summary>
    public bool ApplyStatus(string statusTopic, string? payload, bool retained, DateTime nowUtc)
    {
        payload = payload?.Trim();
        lock (gate)
        {
            if (string.Equals(payload, "online", StringComparison.OrdinalIgnoreCase)) offline.Remove(statusTopic);
            if (!string.Equals(payload, "offline", StringComparison.OrdinalIgnoreCase)) return false;
            if (retained && offline.ContainsKey(statusTopic)) return false;

            offline[statusTopic] = nowUtc;
            foreach (var (topic, track) in tracks)
                if (StatusTopics(topic).Contains(statusTopic)) track.GapFromUtc = null;
            return true;
        }
    }

    /// <summary>Record a reading. False when it is a retained value from an offline device.</summary>
    public bool Arrived(string topic, bool retained, DateTime nowUtc)
    {
        lock (gate)
        {
            if (!tracks.TryGetValue(topic, out var t)) return true;
            if (retained)
            {
                if (OfflineStatus(topic, t) is not null) return false;
                t.LastUtc = nowUtc;
                return true;
            }

            if (t.GapFromUtc is { } from)
            {
                var gap = nowUtc - from;
                if (t.WindowUtc is null || nowUtc - t.WindowUtc > GapWindow)
                    (t.WindowUtc, t.PreviousLongest, t.Longest) = (nowUtc, t.Longest, TimeSpan.Zero);
                if (gap > t.Longest) t.Longest = gap;
                t.Observed += gap;
                t.Gaps++;
            }
            t.LastUtc = t.LastLiveUtc = t.GapFromUtc = nowUtc;
            return true;
        }
    }

    /// <summary>Do not count the time across a broker reconnect as a publish interval.</summary>
    public void ConnectionReset()
    {
        lock (gate)
            foreach (var t in tracks.Values) t.GapFromUtc = null;
    }

    /// <summary>Seconds a reading stays valid: three times the longest recent interval, up to the configured limit.</summary>
    public int StaleAfter(string topic, int configured)
    {
        lock (gate) return tracks.TryGetValue(topic, out var t) ? StaleAfter(t, configured) : configured;
    }

    private static int StaleAfter(Track t, int configured)
    {
        if (configured <= 0 || t.Gaps < MinGaps || t.Observed < MinObserved) return configured;
        var longest = t.Longest > t.PreviousLongest ? t.Longest : t.PreviousLongest;
        return (int)Math.Min(configured, Math.Max(MinSilenceSeconds, Math.Ceiling(longest.TotalSeconds * IntervalMultiplier)));
    }

    /// <summary>State of a topic, and the status topic that reported it offline.</summary>
    public (SourceState State, string? StatusTopic) StateOf(string topic, int configured, DateTime nowUtc)
    {
        lock (gate)
        {
            if (!tracks.TryGetValue(topic, out var t)) return (SourceState.Reporting, null);
            if (OfflineStatus(topic, t) is { } status) return (SourceState.Offline, status);
            var silent = configured > 0
                && (nowUtc - (t.LastUtc ?? t.BoundUtc)).TotalSeconds > StaleAfter(t, configured);
            return (silent ? SourceState.Silent : SourceState.Reporting, null);
        }
    }

    // A live reading after the offline message means the device is back.
    private string? OfflineStatus(string topic, Track t)
        => StatusTopics(topic).FirstOrDefault(s => offline.TryGetValue(s, out var at) && !(t.LastLiveUtc > at));
}
