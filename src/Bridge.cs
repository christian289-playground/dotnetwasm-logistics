using System.Runtime.InteropServices.JavaScript;

namespace Logistics;

/// <summary>화면이 부르는 진입점. 실시간 시뮬레이션 하나를 들고 있다.</summary>
public static partial class Bridge
{
    private static Simulation simulation = null!;

    [JSExport]
    public static string Measure(string name, byte[] positions, byte[] colors) =>
        Json.Write(Catalog.Measure(name, positions, colors));

    [JSExport]
    public static string Parts(string config) => Json.Write(new Design(Config.Parse(config)).Parts());

    [JSExport]
    public static string Layout(string config) => Json.Write(new Design(Config.Parse(config)).Layout());

    [JSExport]
    public static string RuleSource(string config)
    {
        var parsed = Config.Parse(config);
        return new RuleController(parsed.Rules, parsed.DefaultLane).ToSource();
    }

    /// <summary>처음부터 다시 시작한다. warmup초만큼 규칙 표로 미리 진행한 상태에서 보여 준다.</summary>
    [JSExport]
    public static void Reset(string config, double warmup)
    {
        simulation = new Simulation(Config.Parse(config));
        simulation.Run(warmup, 1 / 60d);
    }

    [JSExport]
    public static void Apply(string config) => simulation.Apply(Config.Parse(config));

    [JSExport]
    public static void UseExternalController(bool external) => simulation.External = external;

    [JSExport]
    public static int Advance(double seconds) => simulation.Advance(seconds);

    [JSExport]
    public static string Request() => Json.Write(simulation.Request());

    [JSExport]
    public static void Resolve(int id, int lane) => simulation.Resolve(id, lane);

    [JSExport]
    public static double[] Frame() => simulation.Frame();

    [JSExport]
    public static string Stats() => Json.Write(simulation.Stats());
}
