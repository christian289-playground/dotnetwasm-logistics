namespace Logistics;

/// <summary>센서가 표면 색에서 판별한 색 계열.</summary>
public enum ParcelColor { Brown, Red, Blue, Green, Yellow, Neutral }

/// <summary>센서 아래를 지난 물품 하나의 측정값. 길이 단위는 mm, 부피 단위는 L.</summary>
public sealed record Parcel(int Id, double Length, double Width, double Height, ParcelColor Color, int Red, int Green, int Blue)
{
    public double Volume => Length * Width * Height / 1e6;
}

/// <summary>판단 순간의 레인 하나. Number는 1~4.</summary>
public sealed record LaneState(int Number, int Queue, int Capacity)
{
    public bool IsFull => Queue >= Capacity;
}

/// <summary>판단 순간의 라인 전체. Speed 단위는 m/s, Time 단위는 초.</summary>
public sealed record LineState(double Time, double Speed, IReadOnlyList<LaneState> Lanes)
{
    public LaneState Lane(int number) => Lanes[number - 1];
}

/// <summary>직접 만드는 제어기는 이 클래스를 상속한다. 물품마다 Route가 한 번 호출된다.</summary>
public abstract class Controller
{
    /// <summary>보낼 레인 번호 1~4를 돌려준다. 4는 분기하지 않고 끝까지 가는 레인이다.</summary>
    public abstract int Route(Parcel item, LineState line);
}
