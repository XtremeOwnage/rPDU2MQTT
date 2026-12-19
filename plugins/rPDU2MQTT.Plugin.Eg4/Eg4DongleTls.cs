using System.Security.Cryptography;
using Org.BouncyCastle.Security;
using Org.BouncyCastle.Tls;
using Org.BouncyCastle.Tls.Crypto;
using Org.BouncyCastle.Tls.Crypto.Impl.BC;

namespace rPDU2MQTT.Plugin.Eg4;

/// <summary>The "E Wi-Fi ENC" dongle's TLS 1.2 PSK (DHE-PSK-AES128-GCM-SHA256). Key from pylxpweb (MIT).</summary>
public static class Eg4DongleTls
{
    private static readonly byte[] Key = Convert.FromHexString("4c7578506f77657254656b21");

    /// <summary>First 16 bytes of HMAC-SHA256(key, dongle serial).</summary>
    public static byte[] Psk(string dongleSerial)
        => HMACSHA256.HashData(Key, System.Text.Encoding.ASCII.GetBytes(dongleSerial))[..16];

    public static async Task<Stream> ConnectAsync(Stream transport, string dongleSerial, CancellationToken ct)
    {
        var protocol = new TlsClientProtocol(transport);
        using var abort = ct.Register(() => transport.Dispose());
        await Task.Run(() => protocol.Connect(new Client(Psk(dongleSerial))), ct);
        return protocol.Stream;
    }

    private sealed class Client(byte[] psk)
        : PskTlsClient(new BcTlsCrypto(new SecureRandom()), new BasicTlsPskIdentity("Client_identity", psk))
    {
        protected override int[] GetSupportedCipherSuites() => [CipherSuite.TLS_DHE_PSK_WITH_AES_128_GCM_SHA256];

        protected override ProtocolVersion[] GetSupportedVersions() => ProtocolVersion.TLSv12.Only();

        public override TlsDHGroupVerifier GetDHGroupVerifier() => new AnyGroup();
    }

    /// <summary>The dongle's DH group is its own; accept any prime of 1024 bits or more.</summary>
    private sealed class AnyGroup : TlsDHGroupVerifier
    {
        public bool Accept(Org.BouncyCastle.Tls.Crypto.DHGroup dhGroup) => dhGroup.P.BitLength >= 1024;
    }
}
