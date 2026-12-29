using System.Runtime.InteropServices;

namespace Logistics;

/// <summary>GLB 삼각형과 텍스처 색에서 물품의 실제 크기와 대표 색을 잰다.</summary>
public static class Catalog
{
    /// <param name="positions">삼각형 꼭짓점 xyz(float32, m)의 연속.</param>
    /// <param name="colors">삼각형마다 무게중심에서 읽은 sRGB 3바이트.</param>
    public static Kind Measure(string name, byte[] positions, byte[] colors)
    {
        var p = MemoryMarshal.Cast<byte, float>(positions);
        Span<float> min = [float.MaxValue, float.MaxValue, float.MaxValue];
        Span<float> max = [float.MinValue, float.MinValue, float.MinValue];
        double r = 0, g = 0, b = 0, total = 0;
        for (int triangle = 0, i = 0; i < p.Length; triangle += 3, i += 9)
        {
            for (var j = 0; j < 9; j++)
            {
                var value = p[i + j];
                var axis = j % 3;
                if (value < min[axis]) min[axis] = value;
                if (value > max[axis]) max[axis] = value;
            }

            double ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
            double bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
            double x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
            var area = Math.Sqrt(x * x + y * y + z * z);
            r += area * Linear(colors[triangle]);
            g += area * Linear(colors[triangle + 1]);
            b += area * Linear(colors[triangle + 2]);
            total += area;
        }

        int red = Display(r / total), green = Display(g / total), blue = Display(b / total);
        return new Kind(name, max[0] - min[0], max[2] - min[2], max[1] - min[1], Classify(red, green, blue), red, green, blue);
    }

    public static ParcelColor Classify(int red, int green, int blue)
    {
        double max = Math.Max(red, Math.Max(green, blue)), min = Math.Min(red, Math.Min(green, blue));
        var range = max - min;
        if (max == 0 || range / max < 0.16) return ParcelColor.Neutral;
        var hue = max == red ? (green - blue) / range * 60
            : max == green ? 120 + (blue - red) / range * 60
            : 240 + (red - green) / range * 60;
        if (hue < 0) hue += 360;
        return hue switch
        {
            < 14 or >= 335 => ParcelColor.Red,
            < 46 => ParcelColor.Brown,
            < 72 => ParcelColor.Yellow,
            < 175 => ParcelColor.Green,
            < 270 => ParcelColor.Blue,
            _ => ParcelColor.Neutral
        };
    }

    private static double Linear(byte value)
    {
        var c = value / 255d;
        return c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
    }

    private static int Display(double value) =>
        (int)Math.Round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.Pow(value, 1 / 2.4) - 0.055));
}
