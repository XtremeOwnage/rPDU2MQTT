using System.Threading.Channels;

namespace rPDU2MQTT.Services;

/// <summary>Handles messages one at a time, in the order posted. Posting never waits.</summary>
internal sealed class MessageInbox<T>(Action<T> handle, Action<Exception> failed)
{
    private readonly Channel<T> waiting = Channel.CreateUnbounded<T>(new() { SingleReader = true });

    public void Post(T message) => waiting.Writer.TryWrite(message);

    public async Task RunAsync(CancellationToken ct)
    {
        try
        {
            await foreach (var message in waiting.Reader.ReadAllAsync(ct).ConfigureAwait(false))
                try { handle(message); }
                catch (Exception ex) { failed(ex); }
        }
        catch (OperationCanceledException) { }
    }
}
