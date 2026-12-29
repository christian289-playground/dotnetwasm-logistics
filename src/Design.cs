using System.Globalization;

namespace Logistics;

/// <summary>컨베이어 치수를 Sculta 코드와 분기 팔의 동작 성능으로 바꾼다.</summary>
public sealed class Design
{
    public const double FirstDiverter = 4.4;
    public const double BeltTop = 0.77;
    public const double Clearance = 0.06;
    private const double Density = 1050;      // 분기 팔 재질, kg/m³
    private const double Stiffness = 10e9;    // 탄성 계수, Pa
    private const double ImpactMass = 28;     // 가장 큰 상자를 가정한 충돌 질량, kg
    private const double BaseWindow = 0.12;   // 휨이 없을 때 허용하는 위치 오차, m

    private readonly Config config;

    public Design(Config config)
    {
        this.config = config;
        ArmLength = config.BeltWidth * 1.3;
        ArmMass = config.ArmVolume * Density;
        // 막대의 관성 모멘트와 45° 가감속 운동에서 스윙 시간을 구한다.
        var inertia = ArmMass * ArmLength * ArmLength / 3;
        SwingTime = 2 * Math.Sqrt(Math.PI / 4 * inertia / config.Torque);
        // 외팔보 처짐만큼 분기 위치 여유가 줄어든다.
        var section = ArmHeight * Math.Pow(config.ArmThickness, 3) / 12;
        Deflection = ImpactMass * config.Speed / 0.05 * Math.Pow(ArmLength, 3) / (3 * Stiffness * section);
        Window = Math.Max(0.015, BaseWindow - Deflection);
    }

    public const double ArmHeight = 0.18;
    public double ArmLength { get; }
    public double ArmMass { get; }
    public double SwingTime { get; }
    public double Deflection { get; }
    public double Window { get; }

    public double Diverter(int index) => FirstDiverter + index * config.Spacing;
    public double End => Diverter(2) + 1.4;

    /// <summary>레인 안에서 물품 앞면이 멈추는 위치. 옆 레인은 본선 중심에서, 끝 레인은 본선 끝에서 잰다.</summary>
    public double LaneEnd(int lane) => lane == 3 ? config.LaneLength : config.BeltWidth / 2 + 0.05 + config.LaneLength;

    public object Layout() => new
    {
        diverters = new[] { Diverter(0), Diverter(1), Diverter(2) },
        end = End,
        laneEnds = Enumerable.Range(0, 4).Select(LaneEnd).ToArray(),
        beltTop = BeltTop,
        armMass = ArmMass,
        swing = SwingTime,
        deflection = Deflection,
        window = Window
    };

    public object[] Parts()
    {
        var w = config.BeltWidth;
        var frame = "mat(\"frame\", color=(0.26, 0.31, 0.42), metallic=0.55, roughness=0.38)";
        var steel = "mat(\"steel\", color=(0.68, 0.72, 0.78), metallic=0.9, roughness=0.28)";
        return
        [
            Part("rail", "본선 프레임", Rail(End, w, frame)),
            Part("lane", "분기 레인 프레임", Rail(config.LaneLength, w, frame)),
            Part("leg", "지지 다리", $"""
                leg = box(0.06, 0.06, 0.62, at=[(0, {F(w / 2)}, 0.33), (0, {F(-w / 2)}, 0.33)])
                  | add(box(0.05, {F(w)}, 0.05, at=(0, 0, 0.24)))
                  | add(cyl(0.06, 0.03, segs=24, at=[(0, {F(w / 2)}, 0.015), (0, {F(-w / 2)}, 0.015)]))
                  | {frame}
                """),
            Part("slat", "본선 벨트 판", $"""
                slat = box(0.092, {F(w - 0.02)}, 0.022)
                  | bevel(top_rim, 0.004)
                  | cut(box(0.05, 0.03, 0.05), at=[(0.046, {F(w)} * (i - 3) / 8, 0) for i in range(7)])
                  | mat("belt", color=(0.17, 0.19, 0.24), metallic=0.1, roughness=0.62)
                """),
            Part("roller", "레인 롤러", $"""
                roller = cyl(0.025, {F(w - 0.02)}, segs=20, axis=y)
                  | add(cyl(0.012, {F(w + 0.02)}, segs=12, axis=y))
                  | {steel}
                """),
            Part("arm", "분기 팔", $"""
                _t = {F(config.ArmThickness / 2)}
                arm = extrude2d(fillet2d([(-0.06, -_t - 0.01, 0.01), ({F(ArmLength)}, -_t, 0.008), ({F(ArmLength)}, _t, 0.008), (-0.06, _t + 0.01, 0.01)], segs=6), 0.0, {F(ArmHeight)})
                  | cut(box({F(ArmLength * 0.22)}, 0.3, 0.07), at=[({F(ArmLength * 0.34)}, 0, 0.09), ({F(ArmLength * 0.68)}, 0, 0.09)])
                  | add(cyl(0.055, 0.24, segs=28, z0=-0.03))
                  | mat("arm", color=(1.0, 0.68, 0.22), metallic=0.15, roughness=0.42)
                """),
            Part("motor", "분기기 구동부", $"""
                motor = box(0.24, 0.2, 0.2, z0=0.5) | bevel(all, 0.018, segs=2)
                  | add(cyl(0.07, 0.12, segs=32, z0=0.68))
                  | cut(box(0.012, 0.4, 0.12), at=[(-0.08 + i * 0.032, 0, 0.6) for i in range(6)])
                  | mat("motor", color=(0.15, 0.17, 0.22), metallic=0.6, roughness=0.36)
                """),
            Part("gate", "측정 센서 게이트", $"""
                gate = box(0.12, {F(w + 0.34)}, 0.92, z0=0.7) | bevel(vertical, 0.02)
                  | cut(box(0.3, {F(w + 0.14)}, 0.8, z0=0.6))
                  | add(box(0.09, 0.07, 0.74, at=[(0, {F(w / 2 + 0.12)}, 0.37), (0, {F(-w / 2 - 0.12)}, 0.37)]))
                  | mat("gate", color=(0.78, 0.8, 0.86), metallic=0.35, roughness=0.34)
                """),
            Part("portal", "투입 터널", $"""
                portal = box(1.1, {F(w + 0.46)}, 1.5, z0=0) | bevel(vertical, 0.05, segs=3) | bevel(top_rim, 0.03)
                  | cut(box(1.4, {F(w + 0.12)}, 0.68, z0=0.68))
                  | mat("portal", color=(0.36, 0.4, 0.52), metallic=0.4, roughness=0.42)
                """),
            Part("gantry", "적재 갠트리", $"""
                gantry = box(0.09, 0.09, 1.96, at=[(0.3, 0.76, 0.98), (0.3, -0.76, 0.98)])
                  | add(box(0.1, 1.61, 0.1, at=(0.3, 0, 1.96)))
                  | add(box(2.3, 0.1, 0.12, at=(0.6, 0, 2.04)))
                  | add(box(0.24, 0.24, 0.02, at=[(0.3, 0.76, 0.01), (0.3, -0.76, 0.01)]))
                  | {frame}
                """),
            Part("gripper", "적재 집게", $"""
                gripper = box(0.3, 0.24, 0.035, z0=0.02) | bevel(vertical, 0.03, segs=3)
                  | add(cyl(0.028, 0.03, segs=20, z0=0.0), at=[(0.1, 0.07, 0), (0.1, -0.07, 0), (-0.1, 0.07, 0), (-0.1, -0.07, 0)])
                  | add(cyl(0.05, 0.09, segs=24, z0=0.04))
                  | {steel}
                """)
        ];
    }

    private static object Part(string name, string title, string code) => new { name, title, code };

    private static string Rail(double length, double width, string material)
    {
        var ties = Math.Max(2, (int)Math.Round(length / 0.8));
        return $"""
            rail = box({F(length)}, 0.045, 0.15, at=[({F(length / 2)}, {F(width / 2 + 0.0225)}, 0.67), ({F(length / 2)}, {F(-width / 2 - 0.0225)}, 0.67)])
              | bevel(horizontal, 0.007)
              | cut(box({F(length - 0.1)}, 0.012, 0.045), at=[({F(length / 2)}, {F(width / 2 + 0.045)}, 0.67), ({F(length / 2)}, {F(-width / 2 - 0.045)}, 0.67)])
              | add(box(0.06, {F(width + 0.02)}, 0.05, at=[(0.2 + i * {F((length - 0.4) / (ties - 1))}, 0, 0.63) for i in range({ties})]))
              | {material}
            """;
    }

    private static string F(double value) => value.ToString("0.#####", CultureInfo.InvariantCulture);
}
