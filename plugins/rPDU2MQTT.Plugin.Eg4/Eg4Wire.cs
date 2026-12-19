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
}
