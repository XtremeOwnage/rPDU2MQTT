using rPDU2MQTT.Services;
using Xunit;

namespace rPDU2MQTT.Tests;

public class MessageInboxTests
{
    [Fact]
    public async Task PostingDoesNotWaitForAHandlerInProgress()
    {
        using var release = new ManualResetEventSlim();
        var started = new TaskCompletionSource();
        var handled = new List<int>();
        var all = new TaskCompletionSource();
        var inbox = new MessageInbox<int>(n =>
        {
            if (n == 0) { started.SetResult(); release.Wait(); }
            handled.Add(n);
            if (n == 100) all.SetResult();
        }, _ => { });
        using var stop = new CancellationTokenSource();
        var running = Task.Run(() => inbox.RunAsync(stop.Token));

        inbox.Post(0);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(10));
        for (var n = 1; n <= 100; n++) inbox.Post(n);
        Assert.Empty(handled);

        release.Set();
        await all.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(Enumerable.Range(0, 101), handled);

        stop.Cancel();
        await running.WaitAsync(TimeSpan.FromSeconds(10));
    }

    [Fact]
    public async Task AFailedMessageDoesNotStopTheRest()
    {
        var failures = 0;
        var done = new TaskCompletionSource();
        var inbox = new MessageInbox<int>(n => { if (n == 1) throw new FormatException(); done.SetResult(); }, _ => failures++);
        using var stop = new CancellationTokenSource();
        var running = inbox.RunAsync(stop.Token);
        inbox.Post(1);
        inbox.Post(2);
        await done.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Equal(1, failures);
        stop.Cancel();
        await running;
    }
}
