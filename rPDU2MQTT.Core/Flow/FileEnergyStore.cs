using System.Text.Json;

namespace rPDU2MQTT.Core.Flow;

/// <summary>The default store: one small JSON file.</summary>
public sealed class FileEnergyStore : IEnergyStore
{
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    private readonly string path;
    private readonly Action<string>? warn;

    public FileEnergyStore(string path, Action<string>? warn = null)
    {
        this.path = path;
        this.warn = warn;
    }

    public IReadOnlyDictionary<string, EnergyState> Load()
    {
        TryLoad(out var states);
        return states;
    }

    public bool TryLoad(out IReadOnlyDictionary<string, EnergyState> states)
    {
        states = new Dictionary<string, EnergyState>();
        try
        {
            if (!File.Exists(path)) return true;
            states = JsonSerializer.Deserialize<Dictionary<string, EnergyState>>(File.ReadAllText(path), Json)
                     ?? new Dictionary<string, EnergyState>();
            return true;
        }
        catch (JsonException ex)
        {
            warn?.Invoke($"Could not parse the energy totals at {path} ({ex.Message}). Accumulation restarts from zero, "
                       + "which downstream consumers will read as a meter reset.");
            return true;
        }
        catch (Exception ex)
        {
            warn?.Invoke($"Could not read the energy totals at {path} ({ex.Message}). Totals are not sampled until it can be read.");
            return false;
        }
    }

    public void Save(IReadOnlyDictionary<string, EnergyState> states)
    {
        try
        {
            var dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(states, Json));
            File.Move(tmp, path, overwrite: true);   // atomic on every platform we target
        }
        catch (Exception ex)
        {
            warn?.Invoke($"Could not write the energy totals to {path} ({ex.Message}). They are still being "
                       + "accumulated in memory, but a restart will lose them.");
        }
    }
    /// <summary>The high-water marks, in a file beside the totals — they have to survive a restart.</summary>
    public IReadOnlyDictionary<string, double> LoadPeaks()
    {
        try
        {
            return File.Exists(PeaksPath)
                ? JsonSerializer.Deserialize<Dictionary<string, double>>(File.ReadAllText(PeaksPath))
                  ?? new Dictionary<string, double>()
                : new Dictionary<string, double>();
        }
        catch (Exception ex)
        {
            warn?.Invoke($"Could not read the published high-water marks from {PeaksPath} ({ex.Message}). "
                       + "They start empty, so a counter now reading below what was already published would be "
                       + "read downstream as a meter reset.");
            return new Dictionary<string, double>();
        }
    }

    public void SavePeak(string key, double value)
    {
        // A file has no per-field write.
        try
        {
            var all = new Dictionary<string, double>(LoadPeaks()) { [key] = value };
            File.WriteAllText(PeaksPath, JsonSerializer.Serialize(all));
        }
        catch (Exception ex) { warn?.Invoke($"Could not write the high-water mark for '{key}' to {PeaksPath} ({ex.Message})."); }
    }

    private string PeaksPath => Path.Combine(Path.GetDirectoryName(path) ?? ".",
        Path.GetFileNameWithoutExtension(path) + "-peaks.json");
}
