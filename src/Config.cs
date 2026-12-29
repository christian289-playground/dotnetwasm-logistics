using System.Text.Json;
using System.Text.Json.Serialization;

namespace Logistics;

/// <summary>GLB에서 잰 물품 한 종류. 길이 단위는 m.</summary>
public sealed record Kind(string Name, double Length, double Width, double Height, ParcelColor Color, int Red, int Green, int Blue);

public sealed record Rule(string Field, string Op, double Value, ParcelColor Color, int Lane);

/// <summary>화면에서 바꾸는 모든 조건. 화면과 작업자가 같은 JSON을 주고받는다.</summary>
public sealed record Config
{
    public double Speed { get; init; } = 0.8;
    public double Rate { get; init; } = 26;
    public double Service { get; init; } = 4.5;
    public double Sensor { get; init; } = 2.8;
    public int Seed { get; init; } = 7;

    public double BeltWidth { get; init; } = 0.62;
    public double LaneLength { get; init; } = 2.4;
    public double Spacing { get; init; } = 1.7;
    public double ArmThickness { get; init; } = 0.045;
    public double Torque { get; init; } = 60;

    /// <summary>Sculta가 만든 분기 팔의 실제 부피(m³).</summary>
    public double ArmVolume { get; init; } = 0.006;

    public Kind[] Kinds { get; init; } = [];
    public bool[] Mix { get; init; } = [];
    public int[] Targets { get; init; } = [];
    public Rule[] Rules { get; init; } = [];
    public int DefaultLane { get; init; } = 2;

    public static Config Parse(string json) => JsonSerializer.Deserialize<Config>(json, Json.Options)!;
}

internal static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    public static string Write<T>(T value) => JsonSerializer.Serialize(value, Options);
}
