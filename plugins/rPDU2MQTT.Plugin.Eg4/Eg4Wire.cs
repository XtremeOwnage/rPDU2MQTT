using System.Buffers.Binary;

namespace rPDU2MQTT.Plugin.Eg4;

public sealed class Eg4Exception(string message) : Exception(message);

/// <summary>Modbus read frames (input 0x04, holding 0x03), as RTU or Modbus TCP.</summary>
public static class Eg4Wire
{
    public const byte ReadInput = 0x04;
    public const byte ReadHolding = 0x03;

    public static ushort Crc16(ReadOnlySpan<byte> data)
    {
        ushort crc = 0xFFFF;
        foreach (var b in data)
        {
            crc ^= b;
            for (var i = 0; i < 8; i++)
                crc = (crc & 1) != 0 ? (ushort)((crc >> 1) ^ 0xA001) : (ushort)(crc >> 1);
        }
        return crc;
    }

    public static byte[] RtuReadInputs(int unit, int start, int count) => RtuRead(unit, ReadInput, start, count);

    public static byte[] RtuRead(int unit, byte function, int start, int count)
    {
        var frame = new byte[8];
        frame[0] = (byte)unit;
        frame[1] = function;
        BinaryPrimitives.WriteUInt16BigEndian(frame.AsSpan(2), (ushort)start);
        BinaryPrimitives.WriteUInt16BigEndian(frame.AsSpan(4), (ushort)count);
        BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(6), Crc16(frame.AsSpan(0, 6)));
        return frame;
    }

    /// <summary>Bytes in the RTU reply at the start of <paramref name="buffer"/>; 0 when not known yet, -1 when it is not a reply from <paramref name="unit"/>.</summary>
    public static int RtuFrameLength(IReadOnlyList<byte> buffer, int unit)
    {
        if (buffer.Count == 0) return 0;
        if (buffer[0] != unit) return -1;
        if (buffer.Count < 3) return 0;
        return (buffer[1] & 0x80) != 0 ? 5 : 5 + buffer[2];
    }

    public static ushort[] ParseRtu(ReadOnlySpan<byte> frame, int unit, int count, byte function = ReadInput)
    {
        if (frame.Length < 5) throw new Eg4Exception("Truncated Modbus reply.");
        if (Crc16(frame[..^2]) != BinaryPrimitives.ReadUInt16LittleEndian(frame[^2..]))
            throw new Eg4Exception("Modbus reply failed its CRC.");
        if (frame[0] != unit) throw new Eg4Exception($"Reply from unit {frame[0]}, expected {unit}.");
        return Pdu(frame[1..^2], count, function);
    }

    public static byte[] TcpReadInputs(ushort transaction, int unit, int start, int count)
        => TcpRead(transaction, unit, ReadInput, start, count);

    public static byte[] TcpRead(ushort transaction, int unit, byte function, int start, int count)
    {
        var frame = new byte[12];
        BinaryPrimitives.WriteUInt16BigEndian(frame, transaction);
        BinaryPrimitives.WriteUInt16BigEndian(frame.AsSpan(4), 6);
        frame[6] = (byte)unit;
        frame[7] = function;
        BinaryPrimitives.WriteUInt16BigEndian(frame.AsSpan(8), (ushort)start);
        BinaryPrimitives.WriteUInt16BigEndian(frame.AsSpan(10), (ushort)count);
        return frame;
    }

    /// <summary>Bytes in the Modbus TCP reply at the start of <paramref name="buffer"/>; 0 when not known yet, -1 when it is not one.</summary>
    public static int TcpFrameLength(IReadOnlyList<byte> buffer)
    {
        if (buffer.Count < 6) return 0;
        if (buffer[2] != 0 || buffer[3] != 0) return -1;
        return 6 + (buffer[4] << 8 | buffer[5]);
    }

    /// <summary>The registers, or null for a reply to an earlier request.</summary>
    public static ushort[]? ParseTcp(ReadOnlySpan<byte> frame, ushort transaction, int count, byte function = ReadInput)
    {
        if (frame.Length < 9) throw new Eg4Exception("Truncated Modbus reply.");
        if (BinaryPrimitives.ReadUInt16BigEndian(frame) != transaction) return null;
        return Pdu(frame[7..], count, function);
    }

    private static ushort[] Pdu(ReadOnlySpan<byte> pdu, int count, byte function)
    {
        if ((pdu[0] & 0x80) != 0) throw new Eg4Exception($"Inverter refused the read (Modbus exception {pdu[1]}).");
        if (pdu[0] != function || pdu.Length < 2 || pdu[1] != count * 2 || pdu.Length < 2 + count * 2)
            throw new Eg4Exception("Unexpected Modbus reply.");
        var regs = new ushort[count];
        for (var i = 0; i < count; i++) regs[i] = BinaryPrimitives.ReadUInt16BigEndian(pdu[(2 + i * 2)..]);
        return regs;
    }

    public const byte DongleTranslated = 0xC2;

    private static byte[] Serial10(string serial)
    {
        var b = new byte[10];
        System.Text.Encoding.ASCII.GetBytes(serial.Trim(), 0, Math.Min(10, serial.Trim().Length), b, 0);
        return b;
    }

    /// <summary>A read through the WiFi dongle: LuxPower frame A1 1A, registers little-endian.</summary>
    public static byte[] DongleRead(string dongleSerial, string deviceSerial, byte function, int start, int count)
    {
        var data = new byte[16];
        data[1] = function;
        Serial10(deviceSerial).CopyTo(data, 2);
        BinaryPrimitives.WriteUInt16LittleEndian(data.AsSpan(12), (ushort)start);
        BinaryPrimitives.WriteUInt16LittleEndian(data.AsSpan(14), (ushort)count);

        var frame = new byte[20 + data.Length + 2];
        frame[0] = 0xA1; frame[1] = 0x1A;
        BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(2), 1);
        BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(4), (ushort)(14 + data.Length + 2));
        frame[6] = 0x01;
        frame[7] = DongleTranslated;
        Serial10(dongleSerial).CopyTo(frame, 8);
        BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(18), (ushort)(data.Length + 2));
        data.CopyTo(frame, 20);
        BinaryPrimitives.WriteUInt16LittleEndian(frame.AsSpan(20 + data.Length), Crc16(data));
        return frame;
    }

    /// <summary>Bytes in the dongle frame at the start of <paramref name="buffer"/>; 0 when not known yet, -1 when it does not start a frame.</summary>
    public static int DongleFrameLength(IReadOnlyList<byte> buffer)
    {
        if (buffer.Count == 0) return 0;
        if (buffer[0] != 0xA1 || buffer.Count > 1 && buffer[1] != 0x1A) return -1;
        if (buffer.Count < 6) return 0;
        var length = 6 + (buffer[4] | buffer[5] << 8);
        return length is < 22 or > 1024 ? -1 : length;
    }

    /// <summary>The registers of a reply to this read, or null for any other frame (heartbeat, another client's read, another device).</summary>
    public static ushort[]? ParseDongle(ReadOnlySpan<byte> frame, byte function, int start, int count, ref string deviceSerial)
    {
        if (frame[7] != DongleTranslated) return null;
        var dataLength = BinaryPrimitives.ReadUInt16LittleEndian(frame[18..]);
        if (20 + dataLength > frame.Length || dataLength < 17) throw new Eg4Exception("Truncated dongle reply.");
        var data = frame.Slice(20, dataLength - 2);
        if (Crc16(data) != BinaryPrimitives.ReadUInt16LittleEndian(frame[(20 + dataLength - 2)..]))
            throw new Eg4Exception("Dongle reply failed its CRC.");

        var serial = System.Text.Encoding.ASCII.GetString(data.Slice(2, 10)).TrimEnd('\0');
        if ((data[1] & 0x7F) != function || BinaryPrimitives.ReadUInt16LittleEndian(data[12..]) != start) return null;
        if (deviceSerial.Length > 0 && !string.Equals(serial, deviceSerial, StringComparison.OrdinalIgnoreCase)) return null;
        if ((data[1] & 0x80) != 0) throw new Eg4Exception($"Device refused the read (Modbus exception {data[14]}).");
        if (data[14] != count * 2) return null;
        if (data.Length < 15 + count * 2) throw new Eg4Exception("Truncated dongle reply.");
        if (deviceSerial.Length == 0) deviceSerial = serial;

        var regs = new ushort[count];
        for (var i = 0; i < count; i++) regs[i] = BinaryPrimitives.ReadUInt16LittleEndian(data[(15 + i * 2)..]);
        return regs;
    }
}
