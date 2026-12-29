using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using rPDU2MQTT.Helpers;
using Xunit;

namespace rPDU2MQTT.Tests;

public class IpConnectTests
{
    private static readonly IPAddress[] Here = [IPAddress.Loopback];

    private static int Port(TcpListener l) => ((IPEndPoint)l.LocalEndpoint).Port;

    private static TcpListener Listen()
    {
        var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        return l;
    }

    private static IpConnect.Lookup Dns(List<AddressFamily> asked, Func<AddressFamily, CancellationToken, Task<IPAddress[]>> answer)
        => (_, family, ct) => { lock (asked) asked.Add(family); return answer(family, ct); };

    [Theory]
    [InlineData("Auto", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    [InlineData("PreferIPv4", false)]
    [InlineData("PreferIPv6", true)]
    public void OnlyPreferIPv6PutsIPv6First(string? setting, bool expected) => Assert.Equal(expected, IpConnect.IPv6First(setting));

    [Theory]
    [InlineData("Inherit", "PreferIPv6", true)]
    [InlineData("Inherit", "Auto", false)]
    [InlineData("Auto", "PreferIPv6", true)]
    [InlineData("PreferIPv4", "PreferIPv6", false)]
    [InlineData("PreferIPv6", "PreferIPv4", true)]
    public void InheritUsesTheApplicationSetting(string own, string app, bool expected) => Assert.Equal(expected, IpConnect.IPv6First(own, app));

    [Fact]
    public async Task ResolvesThePreferredVersionThenTheOther()
    {
        var six = IPAddress.Parse("fd00::1");
        IpConnect.Lookup both = (_, f, _) => Task.FromResult(f == AddressFamily.InterNetworkV6 ? [six] : Here);
        Assert.Equal(IPAddress.Loopback, await IpConnect.ResolveAsync("meter", false, both));
        Assert.Equal(six, await IpConnect.ResolveAsync("meter", true, both));
        Assert.Equal(six, await IpConnect.ResolveAsync("meter", false,
            (_, f, _) => f == AddressFamily.InterNetworkV6 ? Task.FromResult<IPAddress[]>([six]) : throw new SocketException((int)SocketError.NoData)));
        await Assert.ThrowsAsync<SocketException>(() => IpConnect.ResolveAsync("meter", false, (_, _, _) => throw new SocketException((int)SocketError.HostNotFound)));
    }

    [Fact]
    public async Task ResolvesTheOtherVersionWhenThePreferredLookupHangs()
    {
        var clock = Stopwatch.StartNew();
        Assert.Equal(IPAddress.Loopback, await IpConnect.ResolveAsync("meter", true, async (_, f, ct) =>
        {
            if (f == AddressFamily.InterNetworkV6) await Task.Delay(TimeSpan.FromSeconds(30), ct);
            return Here;
        }));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(10));
    }

    [Theory]
    [InlineData(false, AddressFamily.InterNetwork)]
    [InlineData(true, AddressFamily.InterNetworkV6)]
    public async Task AsksOnlyForThePreferredVersionWhenItConnects(bool ipv6First, AddressFamily expected)
    {
        using var server = Listen();
        List<AddressFamily> asked = [];
        using var client = await IpConnect.ConnectAsync("strip", Port(server), ipv6First, default, Dns(asked, (_, _) => Task.FromResult(Here)));
        Assert.True(client.Connected);
        Assert.Equal([expected], asked);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FallsBackWhenThePreferredVersionHasNoAddress(bool ipv6First)
    {
        using var server = Listen();
        var preferred = ipv6First ? AddressFamily.InterNetworkV6 : AddressFamily.InterNetwork;
        using var client = await IpConnect.ConnectAsync("strip", Port(server), ipv6First, default,
            Dns([], (f, _) => f == preferred ? throw new SocketException((int)SocketError.NoData) : Task.FromResult(Here)));
        Assert.True(client.Connected);
    }

    [Fact]
    public async Task FallsBackWhenThePreferredLookupHangs()
    {
        using var server = Listen();
        var clock = Stopwatch.StartNew();
        using var client = await IpConnect.ConnectAsync("strip", Port(server), true, default, Dns([], async (f, ct) =>
        {
            if (f == AddressFamily.InterNetworkV6) await Task.Delay(TimeSpan.FromSeconds(30), ct);
            return Here;
        }));
        Assert.True(client.Connected);
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(10));
    }

    [Fact]
    public async Task FallsBackWhenThePreferredAddressRefuses()
    {
        using var server = Listen();
        using var client = await IpConnect.ConnectAsync("strip", Port(server), true, default,
            Dns([], (f, _) => Task.FromResult(f == AddressFamily.InterNetworkV6 ? [IPAddress.Parse("127.0.0.2")] : Here)));
        Assert.Equal(IPAddress.Loopback, ((IPEndPoint)client.Client.RemoteEndPoint!).Address);
    }

    [Fact]
    public async Task ReportsTheRefusalWhenTheFallbackLookupHangs()
    {
        int port;
        using (var closed = Listen()) port = Port(closed);
        var ex = await Assert.ThrowsAsync<SocketException>(() => IpConnect.ConnectAsync("strip", port, false, default, Dns([], async (f, ct) =>
        {
            if (f == AddressFamily.InterNetworkV6) await Task.Delay(TimeSpan.FromSeconds(30), ct);
            return Here;
        })));
        Assert.Equal(SocketError.ConnectionRefused, ex.SocketErrorCode);
    }

    [Fact]
    public async Task StopsWhenCancelled()
    {
        using var limit = new CancellationTokenSource(TimeSpan.FromMilliseconds(200));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => IpConnect.ConnectAsync("strip", 1, false, limit.Token,
            Dns([], async (_, ct) => { await Task.Delay(TimeSpan.FromSeconds(30), ct); return Here; })));
    }

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("localhost")]
    public async Task ConnectsWithRealLookups(string host)
    {
        using var server = Listen();
        using var client = await IpConnect.ConnectAsync(host, Port(server), false, default);
        Assert.True(client.Connected);
    }
}
