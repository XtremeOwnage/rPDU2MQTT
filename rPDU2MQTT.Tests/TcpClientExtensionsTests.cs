using System.Net;
using System.Net.Sockets;
using rPDU2MQTT.Helpers;
using Xunit;

namespace rPDU2MQTT.Tests;

public class TcpClientExtensionsTests
{
    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("localhost")]
    public async Task ConnectsByAddressOrName(string host)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try
        {
            using var client = new TcpClient(AddressFamily.InterNetwork);
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await client.ConnectIPv4Async(host, ((IPEndPoint)listener.LocalEndpoint).Port, limit.Token);
            Assert.True(client.Connected);
        }
        finally { listener.Stop(); }
    }
}
