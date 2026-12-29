using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using rPDU2MQTT.Helpers;
using System.Security.Cryptography;
using System.Text;

namespace rPDU2MQTT.Plugin.Kasa;

public interface IKasaTransport : IDisposable
{
    string Name { get; }

    /// <summary>The IP address last connected to.</summary>
    string? Address => null;

    Task<string> SendAsync(string json, CancellationToken ct);
}

/// <summary>Legacy protocol: XOR over TCP 9999, one connection kept open and reopened after a failure.</summary>
public sealed class KasaXorTransport(string host, int port = 9999, bool ipv6First = false) : IKasaTransport
{
    private readonly SemaphoreSlim gate = new(1, 1);
    private TcpClient? client;

    public string Name => "legacy";

    public string? Address { get; private set; }

    /// <summary>What the last request was doing when it stopped.</summary>
    public string Stage { get; private set; } = "";

    public async Task<string> SendAsync(string json, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var reused = client is not null;
            try { return await ExchangeAsync(json, reused, ct); }
            catch (Exception ex) when (reused && (ex is IOException || ex is SocketException) && !ct.IsCancellationRequested)
            {
                return await ExchangeAsync(json, false, ct);
            }
        }
        finally { gate.Release(); }
    }

    private async Task<string> ExchangeAsync(string json, bool reused, CancellationToken ct)
    {
        var started = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            if (client is null)
            {
                Stage = "connecting";
                client = await IpConnect.ConnectAsync(host, port, ipv6First, ct);
                Address = (client.Client.RemoteEndPoint as IPEndPoint)?.Address.ToString();
            }
            var stream = client.GetStream();
            Stage = "sending";
            await stream.WriteAsync(KasaWire.Encrypt(json), ct);

            Stage = "waiting for the reply";
            var header = new byte[4];
            await stream.ReadExactlyAsync(header, ct);
            var length = BinaryPrimitives.ReadInt32BigEndian(header);
            if (length is < 0 or > 1 << 20) throw new KasaException($"bad frame length {length}");
            Stage = $"reading {length} bytes";
            var body = new byte[length];
            await stream.ReadExactlyAsync(body, ct);
            Stage = "";
            return KasaWire.Decrypt(body);
        }
        catch
        {
            Stage = $"{Stage} after {started.ElapsedMilliseconds} ms{(reused ? " on a reused connection" : "")}";
            client?.Dispose();
            client = null;
            throw;
        }
    }

    public void Dispose()
    {
        client?.Dispose();
        client = null;
    }
}

/// <summary>KLAP: AES over HTTP port 80, after a two-step handshake keyed on the TP-Link account.</summary>
public sealed class KasaKlapTransport : IKasaTransport
{
    private static readonly (string User, string Pass)[] Defaults = [("kasa@tp-link.net", "kasaSetup"), ("", "")];

    private readonly HttpClient http;
    private readonly Uri app;
    private readonly IReadOnlyList<(string User, string Pass)> credentials;
    private readonly SemaphoreSlim gate = new(1, 1);
    private KlapSession? session;
    private string? cookie;
    private DateTime expiresUtc;

    public string Name => "KLAP";

    public string? Address { get; private set; }

    public KasaKlapTransport(string host, string? username, string? password, HttpMessageHandler? handler = null, int port = 80, bool ipv6First = false)
    {
        http = handler is null
            ? new HttpClient(new SocketsHttpHandler
            {
                UseCookies = false,
                ConnectCallback = async (_, ct) =>
                {
                    var client = await IpConnect.ConnectAsync(host, port, ipv6First, ct);
                    Address = (client.Client.RemoteEndPoint as IPEndPoint)?.Address.ToString();
                    return client.GetStream();
                },
            })
            : new HttpClient(handler);
        http.Timeout = Timeout.InfiniteTimeSpan;
        app = new Uri($"http://{(host.Contains(':') && !host.StartsWith('[') ? $"[{host}]" : host)}:{port}/app/");
        var list = new List<(string, string)>();
        if (!string.IsNullOrEmpty(username)) list.Add((username, password ?? ""));
        if (!string.IsNullOrEmpty(username)) list.Add((username, "kasaSetup"));
        list.AddRange(Defaults);
        credentials = list.Distinct().ToList();
    }

    public async Task<string> SendAsync(string json, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            for (var attempt = 0; ; attempt++)
            {
                if (session is null || DateTime.UtcNow >= expiresUtc) await HandshakeAsync(ct);
                var (payload, seq) = session!.Encrypt(Encoding.UTF8.GetBytes(json));
                using var request = Post(new Uri(app, $"request?seq={seq}"), payload);
                using var response = await http.SendAsync(request, ct);
                if (response.StatusCode == HttpStatusCode.Forbidden && attempt == 0) { session = null; continue; }
                if (!response.IsSuccessStatusCode) throw new KasaException($"KLAP request: HTTP {(int)response.StatusCode}");
                return session.Decrypt(await response.Content.ReadAsByteArrayAsync(ct), seq);
            }
        }
        finally { gate.Release(); }
    }

    private async Task HandshakeAsync(CancellationToken ct)
    {
        session = null;
        cookie = null;
        var local = RandomNumberGenerator.GetBytes(16);

        using (var request = Post(new Uri(app, "handshake1"), local))
        using (var response = await http.SendAsync(request, ct))
        {
            if (!response.IsSuccessStatusCode) throw new KasaException($"KLAP handshake1: HTTP {(int)response.StatusCode}");
            var body = await response.Content.ReadAsByteArrayAsync(ct);
            if (body.Length != 48) throw new KasaException($"KLAP handshake1: unexpected {body.Length}-byte answer");
            var remote = body[..16];
            var serverHash = body[16..];
            var (seconds, sessionId) = Cookies(response.Headers);
            cookie = sessionId is null ? null : $"TP_SESSIONID={sessionId}";
            expiresUtc = DateTime.UtcNow.AddSeconds(Math.Max(60, seconds - 1200));

            var match = Candidates().FirstOrDefault(c => c.Version.Handshake1(local, remote, c.Auth).AsSpan().SequenceEqual(serverHash));
            if (match.Version is null)
                throw new KasaException("KLAP: the strip rejected the credentials; set the TP-Link account email and password.");

            using var second = Post(new Uri(app, "handshake2"), match.Version.Handshake2(local, remote, match.Auth));
            using var answer = await http.SendAsync(second, ct);
            if (!answer.IsSuccessStatusCode) throw new KasaException($"KLAP handshake2: HTTP {(int)answer.StatusCode}");
            session = new KlapSession(local, remote, match.Auth);
        }
    }

    private IEnumerable<(KlapVersion Version, byte[] Auth)> Candidates()
    {
        foreach (var (user, pass) in credentials)
            foreach (var v in KlapVersion.All)
                yield return (v, v.AuthHash(user, pass));
    }

    private HttpRequestMessage Post(Uri uri, byte[] body)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, uri) { Content = new ByteArrayContent(body) };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        if (cookie is not null) request.Headers.TryAddWithoutValidation("Cookie", cookie);
        return request;
    }

    internal static (int TimeoutSeconds, string? SessionId) Cookies(HttpResponseHeaders headers)
    {
        var timeout = 86400;
        string? id = null;
        if (!headers.TryGetValues("Set-Cookie", out var values)) return (timeout, id);
        foreach (var part in values.SelectMany(v => v.Split([';', ','], StringSplitOptions.TrimEntries)))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0) continue;
            var (name, value) = (part[..eq], part[(eq + 1)..]);
            if (name.Equals("TP_SESSIONID", StringComparison.OrdinalIgnoreCase)) id = value;
            else if (name.Equals("TIMEOUT", StringComparison.OrdinalIgnoreCase) && int.TryParse(value, out var t)) timeout = t;
        }
        return (timeout, id);
    }

    public void Dispose() => http.Dispose();
}

/// <summary>The two KLAP hash schemes (login version 1 and 2).</summary>
public sealed class KlapVersion
{
    public static readonly KlapVersion V1 = new(
        (u, p) => MD5.HashData([.. MD5.HashData(Encoding.UTF8.GetBytes(u)), .. MD5.HashData(Encoding.UTF8.GetBytes(p))]),
        (l, r, a) => SHA256.HashData([.. l, .. a]),
        (l, r, a) => SHA256.HashData([.. r, .. a]));

    public static readonly KlapVersion V2 = new(
        (u, p) => SHA256.HashData([.. SHA1.HashData(Encoding.UTF8.GetBytes(u)), .. SHA1.HashData(Encoding.UTF8.GetBytes(p))]),
        (l, r, a) => SHA256.HashData([.. l, .. r, .. a]),
        (l, r, a) => SHA256.HashData([.. r, .. l, .. a]));

    public static readonly KlapVersion[] All = [V1, V2];

    private readonly Func<string, string, byte[]> auth;
    private readonly Func<byte[], byte[], byte[], byte[]> h1;
    private readonly Func<byte[], byte[], byte[], byte[]> h2;

    private KlapVersion(Func<string, string, byte[]> auth, Func<byte[], byte[], byte[], byte[]> h1, Func<byte[], byte[], byte[], byte[]> h2)
        => (this.auth, this.h1, this.h2) = (auth, h1, h2);

    public byte[] AuthHash(string user, string pass) => auth(user, pass);
    public byte[] Handshake1(byte[] local, byte[] remote, byte[] authHash) => h1(local, remote, authHash);
    public byte[] Handshake2(byte[] local, byte[] remote, byte[] authHash) => h2(local, remote, authHash);
}

public sealed class KlapSession
{
    private readonly byte[] key;
    private readonly byte[] iv;
    private readonly byte[] sig;
    private int seq;

    public KlapSession(byte[] local, byte[] remote, byte[] authHash)
    {
        key = SHA256.HashData([.. "lsk"u8, .. local, .. remote, .. authHash])[..16];
        var fullIv = SHA256.HashData([.. "iv"u8, .. local, .. remote, .. authHash]);
        iv = fullIv[..12];
        seq = BinaryPrimitives.ReadInt32BigEndian(fullIv.AsSpan(28));
        sig = SHA256.HashData([.. "ldk"u8, .. local, .. remote, .. authHash])[..28];
    }

    public (byte[] Payload, int Seq) Encrypt(byte[] plain)
    {
        seq = unchecked(seq + 1);
        using var aes = Aes.Create();
        aes.Key = key;
        var cipher = aes.EncryptCbc(plain, Iv(seq), PaddingMode.PKCS7);
        return ([.. Signature(seq, cipher), .. cipher], seq);
    }

    public string Decrypt(byte[] payload, int requestSeq)
    {
        if (payload.Length < 48 || (payload.Length - 32) % 16 != 0)
            throw new KasaException($"KLAP: {payload.Length}-byte answer is not a KLAP message");
        var cipher = payload[32..];
        if (!CryptographicOperations.FixedTimeEquals(payload.AsSpan(0, 32), Signature(requestSeq, cipher)))
            throw new KasaException("KLAP: answer signature does not match");
        using var aes = Aes.Create();
        aes.Key = key;
        return Encoding.UTF8.GetString(aes.DecryptCbc(cipher, Iv(requestSeq), PaddingMode.PKCS7));
    }

    private byte[] Iv(int n)
    {
        var b = new byte[16];
        iv.CopyTo(b, 0);
        BinaryPrimitives.WriteInt32BigEndian(b.AsSpan(12), n);
        return b;
    }

    private byte[] Signature(int n, byte[] cipher)
    {
        var s = new byte[4];
        BinaryPrimitives.WriteInt32BigEndian(s, n);
        return SHA256.HashData([.. sig, .. s, .. cipher]);
    }
}
