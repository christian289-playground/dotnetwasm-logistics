using System.Globalization;
using System.Text;

namespace Logistics;

/// <summary>화면의 분기 조건 표를 위에서부터 적용하는 기본 제어기.</summary>
public sealed class RuleController(Rule[] rules, int defaultLane) : Controller
{
    public override int Route(Parcel item, LineState line)
    {
        foreach (var rule in rules)
        {
            if (Matches(rule, item)) return rule.Lane;
        }
        return defaultLane;
    }

    private static bool Matches(Rule rule, Parcel item)
    {
        if (rule.Field == "color") return item.Color == rule.Color;
        var value = rule.Field switch
        {
            "length" => item.Length,
            "width" => item.Width,
            "height" => item.Height,
            _ => item.Volume
        };
        return rule.Op == "ge" ? value >= rule.Value : value <= rule.Value;
    }

    /// <summary>같은 판단을 하는 C# 코드를 만든다. 편집기에서 고쳐 쓰는 출발점이다.</summary>
    public string ToSource()
    {
        var code = new StringBuilder("""
            public class MyController : Controller
            {
                public override int Route(Parcel item, LineState line)
                {

            """);
        foreach (var rule in rules)
        {
            var condition = rule.Field == "color"
                ? $"item.Color == ParcelColor.{rule.Color}"
                : $"item.{char.ToUpperInvariant(rule.Field[0])}{rule.Field[1..]} {(rule.Op == "ge" ? ">=" : "<=")} {rule.Value.ToString(CultureInfo.InvariantCulture)}";
            code.Append($"        if ({condition}) return {rule.Lane};\n");
        }
        return code.Append($"        return {defaultLane};\n    }}\n}}\n").ToString();
    }
}
