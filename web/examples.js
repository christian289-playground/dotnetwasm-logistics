// 편집기에 불러오기만 하며 실행은 사용자가 직접 한다.
export const examples = {
  '크기와 색으로 분류': `public class MyController : Controller
{
    public override int Route(Parcel item, LineState line)
    {
        return item.Color switch
        {
            ParcelColor.Blue or ParcelColor.Green => 3,
            ParcelColor.Red => 4,
            // 빠른 벨트에서는 길이가 흔들리므로 여유를 둡니다.
            _ => item.Length > 430 ? 1 : 2
        };
    }
}
`,
  '막힌 레인 피하기': `public class MyController : Controller
{
    int avoided;

    public override int Route(Parcel item, LineState line)
    {
        int lane = item.Color switch
        {
            ParcelColor.Blue or ParcelColor.Green => 3,
            ParcelColor.Red => 4,
            _ => item.Length > 430 ? 1 : 2
        };

        // 목적지와 달라 오분류가 되지만 본선은 멈추지 않습니다.
        if (line.Lane(lane).IsFull && !line.Lane(4).IsFull)
        {
            Console.WriteLine($"{line.Time:F0}초: 레인 {lane} 포화, 우회 {++avoided}개째");
            return 4;
        }
        return lane;
    }
}
`,
  '측정값 기록': `public class MyController : Controller
{
    readonly List<double> volumes = [];

    public override int Route(Parcel item, LineState line)
    {
        volumes.Add(item.Volume);
        Console.WriteLine($"#{item.Id} {item.Length}×{item.Width}×{item.Height} mm, "
            + $"{item.Color} ({item.Red},{item.Green},{item.Blue}), 평균 {volumes.Average():F0} L");

        if (item.Blue > item.Red || item.Green > item.Red) return 3;
        if (item.Color == ParcelColor.Red) return 4;
        return item.Volume > 100 ? 1 : 2;
    }
}
`,
  '무한 반복 (중지 시험)': `public class MyController : Controller
{
    public override int Route(Parcel item, LineState line)
    {
        // 중지를 누르거나 5초가 지나면 작업자를 종료합니다.
        while (true) { }
    }
}
`
};
