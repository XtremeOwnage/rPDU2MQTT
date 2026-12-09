namespace rPDU2MQTT.Core.Flow;

/// <summary>Where accumulated energy lives between samples — and, crucially, across restarts.</summary>
public interface IEnergyStore
{
    /// <summary>Everything known so far, keyed by node id.</summary>
    IReadOnlyDictionary<string, EnergyState> Load();

    /// <summary>False when the store could not be read, as opposed to holding nothing.</summary>
    bool TryLoad(out IReadOnlyDictionary<string, EnergyState> states)
    {
        states = Load();
        return true;
    }

    /// <summary>Persist the whole set.</summary>
    void Save(IReadOnlyDictionary<string, EnergyState> states);

    /// <summary>The highest figure already published for each export key.</summary>
    IReadOnlyDictionary<string, double> LoadPeaks() => new Dictionary<string, double>();

    /// <summary>Persist one high-water mark, as it moves.</summary>
    void SavePeak(string key, double value) { }
}

/// <summary>Keeps the totals in memory only.</summary>
public sealed class MemoryEnergyStore : IEnergyStore
{
    private IReadOnlyDictionary<string, EnergyState> held = new Dictionary<string, EnergyState>();
    public IReadOnlyDictionary<string, EnergyState> Load() => held;
    public void Save(IReadOnlyDictionary<string, EnergyState> states) => held = states;
}
