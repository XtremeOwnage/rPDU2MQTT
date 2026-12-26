using rPDU2MQTT.Core.History;
using Xunit;

namespace rPDU2MQTT.Tests;

public class RecentReadsTests : IDisposable
{
    private static readonly DateTime Now = new(2026, 6, 10, 12, 0, 0, DateTimeKind.Utc);
    private readonly string root = Path.Combine(Path.GetTempPath(), "rpdu-recent-" + Guid.NewGuid().ToString("n"));
    private readonly DateTime[] steps = [.. Enumerable.Range(0, 5).Select(d => new DateTime(2026, 6, 5 + d, 0, 0, 0, DateTimeKind.Utc).AddSeconds(-1))];

    public void Dispose() { try { Directory.Delete(root, true); } catch (IOException) { } }

    private static IEnumerable<(DateTime, double)> Hours(double value)
        => Enumerable.Range(0, 24 * 8).Select(h => (Now.Date.AddDays(-8).AddHours(h).AddMinutes(59), value));

    [Fact]
    public void A_series_imported_after_it_was_asked_for_is_found()
    {
        var store = new LocalSeriesStore(root);
        Assert.All(store.Series("a", "energy", steps, Now), v => Assert.True(double.IsNaN(v)));
        store.Import("a", "energy", Hours(3), Now);
        Assert.All(store.Series("a", "energy", steps, Now), v => Assert.Equal(3, v));
    }

    [Fact]
    public void Days_replaced_after_they_were_read_are_read_again()
    {
        var store = new LocalSeriesStore(root);
        store.Import("a", "energy", Hours(3), Now);
        Assert.Equal(3, store.Series("a", "energy", steps, Now)[2]);
        store.Import("a", "energy", Hours(7), Now, replace: true);
        Assert.All(store.Series("a", "energy", steps, Now), v => Assert.Equal(7, v));
    }

    [Fact]
    public void A_renamed_series_is_read_under_its_new_name_only()
    {
        var store = new LocalSeriesStore(root);
        store.Import("a", "energy", Hours(3), Now);
        Assert.Equal(3, store.Series("a", "energy", steps, Now)[2]);
        store.Rename([("a", "b")], ["energy"]);
        Assert.True(double.IsNaN(store.Series("a", "energy", steps, Now)[2]));
        Assert.Equal(3, store.Series("b", "energy", steps, Now)[2]);
    }

    [Fact]
    public void A_snapshot_reads_the_same_as_the_file()
    {
        var path = Path.Combine(root, "x.rts");
        var file = SeriesFile.Create(path, 60, Now.Date);
        file.WriteMany([(1, 1.5), (4, 4.5)]);
        var whole = SeriesFile.Snapshot(path)!;
        Assert.Equal(file.Slots(), whole.Slots());
        foreach (var (slot, count) in new[] { (0L, 3), (2L, 10), (5L, 2), (9L, 1), (-1L, 2) }) Assert.Equal(file.Read(slot, count), whole.Read(slot, count));
        Assert.Equal(file.At(3, 2), whole.At(3, 2));
    }
}
