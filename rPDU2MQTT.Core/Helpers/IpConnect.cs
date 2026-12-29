using System.Net;
using System.Net.Sockets;

namespace rPDU2MQTT.Helpers;

/// <summary>TCP connect with a preferred IP version and fallback.</summary>
public static class IpConnect
{
    private static readonly TimeSpan HeadStart = TimeSpan.FromSeconds(1);

    public delegate Task<IPAddress[]> Lookup(string host, AddressFamily family, CancellationToken ct);

    public static bool IPv6First(string? app) => string.Equals(app?.Trim(), "PreferIPv6", StringComparison.OrdinalIgnoreCase);

    public static bool IPv6First(string? own, string? app)
        => IPv6First(own) || (!string.Equals(own?.Trim(), "PreferIPv4", StringComparison.OrdinalIgnoreCase) && IPv6First(app));

    public static async Task<IPAddress> ResolveAsync(string host, bool ipv6First, Lookup? lookup = null)
    {
        if (IPAddress.TryParse(host, out var literal)) return literal;
        lookup ??= Dns.GetHostAddressesAsync;
        using var stop = new CancellationTokenSource();
        var preferred = FirstAsync(ipv6First ? AddressFamily.InterNetworkV6 : AddressFamily.InterNetwork);
        await Task.WhenAny(preferred, Task.Delay(HeadStart));
        if (preferred.IsCompleted && await preferred is { } quick) return quick;

        var other = FirstAsync(ipv6First ? AddressFamily.InterNetwork : AddressFamily.InterNetworkV6);
        var found = await await Task.WhenAny(preferred.IsCompleted ? other : preferred, other)
            ?? await other ?? await preferred
            ?? throw new SocketException((int)SocketError.HostNotFound);
        stop.Cancel();
        return found;

        async Task<IPAddress?> FirstAsync(AddressFamily family)
        {
            try { return (await lookup(host, family, stop.Token)).FirstOrDefault(); }
            catch (Exception ex) when (ex is SocketException or OperationCanceledException) { return null; }
        }
    }

    public static async Task<TcpClient> ConnectAsync(string host, int port, bool ipv6First, CancellationToken ct, Lookup? lookup = null)
    {
        if (IPAddress.TryParse(host, out var literal)) return await OpenAsync([literal], port, ct);

        lookup ??= Dns.GetHostAddressesAsync;
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var fallbackLookup = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);

        var preferred = new Attempt(ipv6First ? AddressFamily.InterNetworkV6 : AddressFamily.InterNetwork);
        var fallback = new Attempt(ipv6First ? AddressFamily.InterNetwork : AddressFamily.InterNetworkV6);
        preferred.Start(host, port, lookup, stop.Token, stop.Token);
        await Task.WhenAny(preferred.Task, Task.Delay(HeadStart, stop.Token));

        List<Attempt> running = [preferred];
        if (!preferred.Task.IsCompletedSuccessfully && !ct.IsCancellationRequested)
        {
            fallback.Start(host, port, lookup, fallbackLookup.Token, stop.Token);
            running.Add(fallback);
        }

        while (running.Count > 0)
        {
            await Task.WhenAny(running.Select(a => a.Task));
            var done = running.First(a => a.Task.IsCompleted);
            running.Remove(done);
            if (done.Task.IsCompletedSuccessfully)
            {
                stop.Cancel();
                foreach (var late in running) late.Discard();
                return done.Task.Result;
            }
            if (done == preferred && preferred.Resolved && !fallback.Resolved) fallbackLookup.CancelAfter(HeadStart);
        }

        ct.ThrowIfCancellationRequested();
        return await (fallback.Resolved && !preferred.Resolved ? fallback : preferred).Task;
    }

    private static async Task<TcpClient> OpenAsync(IPAddress[] addresses, int port, CancellationToken ct)
    {
        var client = new TcpClient(addresses[0].AddressFamily) { NoDelay = true };
        try { await client.ConnectAsync(addresses, port, ct); }
        catch { client.Dispose(); throw; }
        return client;
    }

    private sealed class Attempt(AddressFamily family)
    {
        private volatile bool resolved;

        public bool Resolved => resolved;

        public Task<TcpClient> Task { get; private set; } = null!;

        public void Start(string host, int port, Lookup lookup, CancellationToken lookupCt, CancellationToken connectCt)
            => Task = RunAsync(host, port, lookup, lookupCt, connectCt);

        public void Discard() => Task.ContinueWith(t =>
        {
            if (t.IsCompletedSuccessfully) t.Result.Dispose();
            else _ = t.Exception;
        }, TaskScheduler.Default);

        private async Task<TcpClient> RunAsync(string host, int port, Lookup lookup, CancellationToken lookupCt, CancellationToken connectCt)
        {
            var addresses = await lookup(host, family, lookupCt);
            if (addresses.Length == 0) throw new SocketException((int)SocketError.HostNotFound);
            resolved = true;
            return await OpenAsync(addresses, port, connectCt);
        }
    }
}
