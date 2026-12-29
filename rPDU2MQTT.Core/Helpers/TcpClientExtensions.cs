using System.Net;
using System.Net.Sockets;

namespace rPDU2MQTT.Helpers;

public static class TcpClientExtensions
{
    /// <summary>Connect over IPv4, asking DNS for IPv4 addresses only.</summary>
    public static async Task ConnectIPv4Async(this TcpClient client, string host, int port, CancellationToken ct)
        => await client.ConnectAsync(await Dns.GetHostAddressesAsync(host, AddressFamily.InterNetwork, ct), port, ct);
}
