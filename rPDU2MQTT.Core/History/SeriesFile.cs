using System.Buffers.Binary;

namespace rPDU2MQTT.Core.History;

/// <summary>One chunk of a series: a header, then one reading per interval. NaN is no reading (#502).</summary>
public sealed class SeriesFile
{
    /// <summary>File signature.</summary>
    public static ReadOnlySpan<byte> Magic => "RPDU_TS1"u8;

    public const int HeaderBytes = 32;
    public const int SlotBytes = 8;

    public string Path { get; }
    public int IntervalSeconds { get; }
    public DateTime Start { get; }

    // The readings of a file read whole, when it was.
    private double[]? held;

    private SeriesFile(string path, int intervalSeconds, DateTime start)
    {
        Path = path;
        IntervalSeconds = intervalSeconds;
        Start = start;
    }

    /// <summary>The slot for a moment, or -1 before the chunk's start.</summary>
    public long SlotOf(DateTime whenUtc)
    {
        var seconds = (long)Math.Floor((DateTime.SpecifyKind(whenUtc, DateTimeKind.Utc) - Start).TotalSeconds);
        return seconds < 0 ? -1 : seconds / IntervalSeconds;
    }

    /// <summary>The moment a slot begins.</summary>
    public DateTime TimeOf(long slot) => Start.AddSeconds(slot * (double)IntervalSeconds);

    /// <summary>Open a chunk, creating it if missing.</summary>
    public static SeriesFile Create(string path, int intervalSeconds, DateTime startUtc)
    {
        if (intervalSeconds <= 0) throw new ArgumentOutOfRangeException(nameof(intervalSeconds));
        var start = DateTime.SpecifyKind(startUtc, DateTimeKind.Utc);
        var dir = System.IO.Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

        using var stream = new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
        if (stream.Length >= HeaderBytes) return Open(path) ?? throw new InvalidDataException($"{path} is not a series file.");

        Span<byte> header = stackalloc byte[HeaderBytes];
        header.Clear();
        Magic.CopyTo(header);
        BinaryPrimitives.WriteInt32LittleEndian(header[8..], 1);                                  // version
        BinaryPrimitives.WriteInt32LittleEndian(header[12..], intervalSeconds);
        BinaryPrimitives.WriteInt64LittleEndian(header[16..], new DateTimeOffset(start).ToUnixTimeSeconds());
        BinaryPrimitives.WriteInt32LittleEndian(header[24..], SlotBytes);                          // one float64 per slot
        stream.Position = 0;
        stream.Write(header);
        stream.Flush();
        return new SeriesFile(path, intervalSeconds, start);
    }

    /// <summary>A chunk's header, or null when missing or invalid.</summary>
    public static SeriesFile? Open(string path) => Open(path, 0);

    /// <summary>Open a chunk read-only. Small ones are read whole.</summary>
    public static SeriesFile? Snapshot(string path) => Open(path, 128 * 1024);

    private static SeriesFile? Open(string path, int wholeUpTo)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (stream.Length < HeaderBytes) return null;
            Span<byte> header = stackalloc byte[HeaderBytes];
            stream.ReadExactly(header);
            if (!header[..8].SequenceEqual(Magic)) return null;
            var interval = BinaryPrimitives.ReadInt32LittleEndian(header[12..]);
            if (interval <= 0) return null;
            var start = DateTimeOffset.FromUnixTimeSeconds(BinaryPrimitives.ReadInt64LittleEndian(header[16..])).UtcDateTime;
            var file = new SeriesFile(path, interval, start);
            if (stream.Length <= wholeUpTo)
            {
                var bytes = new byte[(stream.Length - HeaderBytes) / SlotBytes * SlotBytes];
                stream.ReadExactly(bytes);
                file.held = new double[bytes.Length / SlotBytes];
                for (var i = 0; i < file.held.Length; i++) file.held[i] = BinaryPrimitives.ReadDoubleLittleEndian(bytes.AsSpan(i * SlotBytes));
            }
            return file;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    /// <summary>Slots in the file, ignoring a partial last one.</summary>
    public long Slots()
    {
        if (held is not null) return held.Length;
        try
        {
            var length = new FileInfo(Path).Length;
            return length <= HeaderBytes ? 0 : (length - HeaderBytes) / SlotBytes;
        }
        catch (IOException) { return 0; }
    }

    /// <summary>Write one reading. Skipped slots are NaN.</summary>
    public void Write(long slot, double value)
    {
        if (slot < 0) return;
        using var stream = new FileStream(Path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
        var want = HeaderBytes + slot * SlotBytes;
        if (stream.Length < want) Fill(stream, stream.Length < HeaderBytes ? HeaderBytes : stream.Length, want);
        stream.Position = want;
        Span<byte> slotBytes = stackalloc byte[SlotBytes];
        BinaryPrimitives.WriteDoubleLittleEndian(slotBytes, value);
        stream.Write(slotBytes);
        stream.Flush();
    }

    /// <summary>Write several readings.</summary>
    public void WriteMany(IEnumerable<(long Slot, double Value)> readings)
    {
        using var stream = new FileStream(Path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
        Span<byte> slotBytes = stackalloc byte[SlotBytes];
        foreach (var (slot, value) in readings.OrderBy(r => r.Slot))
        {
            if (slot < 0) continue;
            var want = HeaderBytes + slot * SlotBytes;
            if (stream.Length < want) Fill(stream, Math.Max(stream.Length, HeaderBytes), want);
            stream.Position = want;
            BinaryPrimitives.WriteDoubleLittleEndian(slotBytes, value);
            stream.Write(slotBytes);
        }
        stream.Flush();
    }

    /// <summary>Write readings into empty slots only. Returns how many were written.</summary>
    public int WriteGaps(IEnumerable<(long Slot, double Value)> readings)
    {
        var written = 0;
        using var stream = new FileStream(Path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite);
        Span<byte> slotBytes = stackalloc byte[SlotBytes];
        foreach (var (slot, value) in readings.OrderBy(r => r.Slot))
        {
            if (slot < 0 || !double.IsFinite(value)) continue;
            var want = HeaderBytes + slot * SlotBytes;
            if (stream.Length < want) Fill(stream, Math.Max(stream.Length, HeaderBytes), want);
            else if (stream.Length >= want + SlotBytes)
            {
                stream.Position = want;
                stream.ReadExactly(slotBytes);
                if (!double.IsNaN(BinaryPrimitives.ReadDoubleLittleEndian(slotBytes))) continue;
            }
            stream.Position = want;
            BinaryPrimitives.WriteDoubleLittleEndian(slotBytes, value);
            stream.Write(slotBytes);
            written++;
        }
        stream.Flush();
        return written;
    }

    /// <summary>`count` readings from `slot`; NaN where empty or past the end.</summary>
    public double[] Read(long slot, int count)
    {
        var values = new double[Math.Max(0, count)];
        Array.Fill(values, double.NaN);
        if (count <= 0 || slot < 0) return values;
        if (held is not null)
        {
            if (slot < held.Length) held.AsSpan((int)slot, (int)Math.Min(count, held.Length - slot)).CopyTo(values);
            return values;
        }

        try
        {
            using var stream = new FileStream(Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            var slots = stream.Length <= HeaderBytes ? 0 : (stream.Length - HeaderBytes) / SlotBytes;
            if (slot >= slots) return values;

            var take = (int)Math.Min(count, slots - slot);
            var buffer = new byte[take * SlotBytes];
            stream.Position = HeaderBytes + slot * SlotBytes;
            stream.ReadExactly(buffer, 0, buffer.Length);
            for (var i = 0; i < take; i++)
                values[i] = BinaryPrimitives.ReadDoubleLittleEndian(buffer.AsSpan(i * SlotBytes));
        }
        catch (IOException) { /* a file being written to answers what it can */ }
        catch (UnauthorizedAccessException) { }
        return values;
    }

    /// <summary>Every slot of the file at `path`, or none when missing or invalid.</summary>
    public static double[] Load(string path)
    {
        try
        {
            var bytes = File.ReadAllBytes(path).AsSpan();
            if (bytes.Length < HeaderBytes || !bytes[..8].SequenceEqual(Magic)) return [];
            var values = new double[(bytes.Length - HeaderBytes) / SlotBytes];
            for (var i = 0; i < values.Length; i++)
                values[i] = BinaryPrimitives.ReadDoubleLittleEndian(bytes[(HeaderBytes + i * SlotBytes)..]);
            return values;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return []; }
    }

    /// <summary>The last reading at or before `slot`, within `lookBack` slots, or NaN.</summary>
    public double At(long slot, int lookBack)
    {
        if (slot < 0) return double.NaN;
        var from = Math.Max(0, slot - Math.Max(0, lookBack));
        var window = Read(from, (int)(slot - from + 1));
        for (var i = window.Length - 1; i >= 0; i--)
            if (!double.IsNaN(window[i])) return window[i];
        return double.NaN;
    }

    /// <summary>Extend a file with NaN.</summary>
    private static void Fill(FileStream stream, long from, long to)
    {
        Span<byte> nan = stackalloc byte[SlotBytes];
        BinaryPrimitives.WriteDoubleLittleEndian(nan, double.NaN);
        stream.Position = from;
        for (var at = from; at < to; at += SlotBytes) stream.Write(nan);
    }
}
