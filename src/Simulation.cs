namespace Logistics;

/// <summary>
/// 본선·분기 팔·레인·적재 작업의 흐름을 시간 단계로 계산한다.
/// 물품은 앞 물품보다 앞설 수 없고, 분기 팔은 도착 순간의 실제 각도대로 물품을 보낸다.
/// </summary>
public sealed class Simulation
{
    public const int Lanes = 4;
    public const int ItemFields = 9;
    public const int HeaderFields = 13;
    private const double Gap = 0.04;
    private const double Latency = 0.15;      // 측정과 제어 신호 전달에 걸리는 시간, s
    private const double Slip = 0.01;         // 이동 거리 대비 위치 추적 오차(표준편차)
    private const double TransferTime = 1.1;
    private const double ShippingTime = 3;
    private const int PalletSize = 4;
    private const int HistoryLength = 120;

    private sealed class Item
    {
        public required int Id;
        public required int KindIndex;
        public required Kind Kind;
        public double S;                 // 본선 위 중심 위치
        public double P;                 // 레인 위 중심 위치
        public bool Read;
        public Parcel? Reading;
        public int Route;                // 제어기의 결정, 1~4
        public double ReadyAt = double.PositiveInfinity;
        public double TrackingError;
        public int Next;                 // 다음에 만날 분기기
        public int PassedUndecided;
        public string? Fault;
        public int Lane = -1;
        public bool Missed;
        public double EnteredAt;
        public double Transfer;
        public double SlotSide, SlotBase, FromP;
        public double Length => Kind.Length;
    }

    private Config config;
    private readonly Controller? controller;
    private Design design;
    private RuleController rules;
    private readonly Random random;
    private readonly List<Item> main = [];
    private readonly List<Item>[] lanes = [[], [], [], []];
    private readonly List<Item>[] pallets = [[], [], [], []];
    private readonly Item?[] crossing = new Item?[3];
    private readonly double[] arms = new double[3];
    private readonly bool[] held = new bool[Lanes];
    private readonly double[] service = new double[Lanes];   // 남은 작업 시간, 0이면 대기
    private readonly double[] shipping = new double[Lanes];
    private readonly double[] occupancy = new double[Lanes];
    private readonly double[] blocked = new double[Lanes];
    private readonly int[] laneDone = new int[Lanes];
    private readonly Queue<int> backlog = new();
    private readonly Queue<double> finished = new();
    private readonly Dictionary<string, int> reasons = [];
    private readonly Queue<object> misses = new();
    private readonly Queue<double[]> history = new();
    private double nextFeed, nextHistory, travel;
    private int nextId, entered, done, sorted, missed, rejected, shipped;
    private double transit;
    private Item? pending;

    public Simulation(Config config, Controller? controller = null)
    {
        this.config = config;
        design = new Design(config);
        random = new Random(config.Seed);
        this.controller = controller;
        rules = new RuleController(config.Rules, config.DefaultLane);
    }

    public double Time { get; private set; }

    /// <summary>참이면 판단이 필요할 때 멈추고 화면 쪽 작업자의 응답을 기다린다.</summary>
    public bool External { get; set; }

    public int PendingId => pending?.Id ?? 0;

    public void Apply(Config next)
    {
        config = next;
        design = new Design(next);
        rules = new RuleController(next.Rules, next.DefaultLane);
    }

    public void Run(double seconds, double step)
    {
        for (var steps = (int)Math.Round(seconds / step); steps > 0; steps--) Step(step);
    }

    /// <summary>경과 시간만큼 진행한다. 외부 판단을 기다리게 되면 그 물품 번호를 돌려준다.</summary>
    public int Advance(double seconds)
    {
        if (pending is not null)
        {
            if (External) return pending.Id;
            Decide(pending, Ask(pending));
        }
        var steps = (int)Math.Ceiling(seconds * 60);
        for (var i = 0; i < steps && pending is null; i++) Step(seconds / steps);
        return PendingId;
    }

    public object Request() => new { item = pending!.Reading, line = Line() };

    public void Resolve(int id, int lane)
    {
        if (pending?.Id == id) Decide(pending, lane);
    }

    private void Step(double h)
    {
        Time += h;
        travel += config.Speed * h;
        Feed();
        MoveLanes(h);
        MoveMain(h);
        MoveArms(h);
        Record(h);
    }

    private void Feed()
    {
        if (Time >= nextFeed)
        {
            nextFeed = Time + 60 / config.Rate * (0.7 + 0.6 * random.NextDouble());
            var kind = PickKind();
            if (kind >= 0) backlog.Enqueue(kind);
        }

        if (!backlog.TryPeek(out var index)) return;
        var next = config.Kinds[index];
        if (next.Width + Design.Clearance > config.BeltWidth)
        {
            backlog.Dequeue();
            rejected++;
            return;
        }
        if (main.Count > 0 && main[^1].S - main[^1].Length / 2 - Gap < next.Length) return;
        backlog.Dequeue();
        entered++;
        main.Add(new Item { Id = ++nextId, KindIndex = index, Kind = next, S = next.Length / 2, EnteredAt = Time });
    }

    private int PickKind()
    {
        var active = config.Mix.Count(on => on);
        if (active == 0) return -1;
        var pick = random.Next(active);
        for (var i = 0; ; i++)
        {
            if (config.Mix[i] && pick-- == 0) return i;
        }
    }

    private void MoveMain(double h)
    {
        Array.Clear(held);
        for (var i = 0; i < main.Count; i++)
        {
            var item = main[i];
            var limit = double.PositiveInfinity;
            if (i > 0) limit = main[i - 1].S - (main[i - 1].Length + item.Length) / 2 - Gap;
            else if (lanes[3].Count > 0) limit = design.End + lanes[3][^1].P - (lanes[3][^1].Length + item.Length) / 2 - Gap;
            for (var k = item.Next; k < 3; k++)
            {
                if (crossing[k] is { } other) limit = Math.Min(limit, design.Diverter(k) - (other.Length + item.Length) / 2 - Gap);
            }

            var next = Math.Max(item.S, Math.Min(item.S + config.Speed * h, limit));
            if (!item.Read && next >= config.Sensor) Read(item);
            if (Arrive(item, ref next))
            {
                main.RemoveAt(i--);
                continue;
            }
            item.S = next;
        }
    }

    /// <summary>분기기나 본선 끝에 닿은 물품을 처리한다. 레인으로 옮겼으면 참이다.</summary>
    private bool Arrive(Item item, ref double next)
    {
        while (item.Next < 3 && next >= design.Diverter(item.Next))
        {
            var k = item.Next;
            if (arms[k] >= 0.5)
            {
                if (!HasRoom(k, item))
                {
                    next = design.Diverter(k);
                    held[k] = true;
                    return false;
                }
                if (item.Route != k + 1) item.Fault = "팔 간섭";
                crossing[k] = item;
                Enter(item, k);
                return true;
            }

            if (Time < item.ReadyAt) item.PassedUndecided |= 1 << k;
            else if (item.Route == k + 1) item.Fault = Math.Abs(item.TrackingError) > design.Window ? "위치 추적 오차" : "팔 동작 지연";
            item.Next++;
        }

        if (next < design.End) return false;
        if (!HasRoom(3, item))
        {
            next = design.End;
            held[3] = true;
            return false;
        }
        Enter(item, 3);
        return true;
    }

    private bool HasRoom(int lane, Item item)
    {
        if (lanes[lane].Count == 0) return true;
        var last = lanes[lane][^1];
        var needed = lane == 3 ? item.Length / 2 : config.BeltWidth / 2 + item.Length;
        return last.P - last.Length / 2 - Gap >= needed;
    }

    private void Enter(Item item, int lane)
    {
        item.Lane = lane;
        lanes[lane].Add(item);
        var target = config.Targets[item.KindIndex];
        if (lane + 1 == target) return;

        item.Missed = true;
        missed++;
        var reason = item.Route != target ? "분기 조건"
            : (item.PassedUndecided >> (item.Route - 1) & 1) != 0 ? "판단 지연"
            : item.Fault ?? "팔 간섭";
        reasons[reason] = reasons.GetValueOrDefault(reason) + 1;
        misses.Enqueue(new { id = item.Id, time = Time, kind = item.Kind.Name, target, lane = lane + 1, reason });
        if (misses.Count > 6) misses.Dequeue();
    }

    private void Read(Item item)
    {
        item.Read = true;
        // 길이는 벨트 이동량으로 재므로 속도에 비례해 흔들리고, 폭과 높이는 5 mm 간격의 광축으로 잰다.
        var length = item.Length + config.Speed * 0.01 * Noise();
        int Shade(int value) => Math.Clamp(value + (int)Math.Round(4 * Noise()), 0, 255);
        int red = Shade(item.Kind.Red), green = Shade(item.Kind.Green), blue = Shade(item.Kind.Blue);
        item.Reading = new Parcel(item.Id, Math.Round(length * 1000), Beam(item.Kind.Width), Beam(item.Kind.Height),
            Catalog.Classify(red, green, blue), red, green, blue);
        if (External) pending = item;
        else Decide(item, Ask(item));

        static double Beam(double size) => Math.Round(size / 0.005) * 5;
    }

    private double Noise() => random.NextDouble() * 2 - 1;

    private int Ask(Item item) => (controller ?? rules).Route(item.Reading!, Line());

    private void Decide(Item item, int lane)
    {
        if (lane is < 1 or > Lanes) throw new InvalidOperationException($"Route가 {lane}을 돌려주었습니다. 1~4만 사용할 수 있습니다.");
        pending = null;
        item.Route = lane;
        item.ReadyAt = Time + Latency;
        if (lane == 4) return;
        var normal = Math.Sqrt(-2 * Math.Log(1 - random.NextDouble())) * Math.Cos(2 * Math.PI * random.NextDouble());
        item.TrackingError = normal * Slip * (design.Diverter(lane - 1) - config.Sensor);
    }

    private LineState Line() =>
        new(Time, config.Speed, [.. Enumerable.Range(0, Lanes).Select(lane => new LaneState(lane + 1, lanes[lane].Count, Capacity(lane)))]);

    private int Capacity(int lane)
    {
        double length = 0;
        var count = 0;
        for (var i = 0; i < config.Kinds.Length; i++)
        {
            if (config.Targets[i] != lane + 1 || !config.Mix[i]) continue;
            length += config.Kinds[i].Length;
            count++;
        }
        return Math.Max(1, (int)((config.LaneLength + Gap) / ((count > 0 ? length / count : 0.5) + Gap)));
    }

    private void MoveArms(double h)
    {
        for (var k = 0; k < 3; k++)
        {
            var open = crossing[k] is not null;
            if (!open)
            {
                var lead = config.Speed * (design.SwingTime + 0.05) + 0.1;
                foreach (var item in main)
                {
                    if (item.Next > k) continue;
                    open = item.S >= design.Diverter(k) - lead && item.Route == k + 1
                        && Time >= item.ReadyAt && Math.Abs(item.TrackingError) <= design.Window;
                    break;
                }
            }
            arms[k] = Math.Clamp(arms[k] + (open ? h : -h) / design.SwingTime, 0, 1);
        }
    }

    private void MoveLanes(double h)
    {
        for (var lane = 0; lane < Lanes; lane++)
        {
            var queue = lanes[lane];
            for (var i = 0; i < queue.Count; i++)
            {
                var item = queue[i];
                var limit = i == 0 ? design.LaneEnd(lane) - item.Length / 2
                    : queue[i - 1].P - (queue[i - 1].Length + item.Length) / 2 - Gap;
                item.P = Math.Max(item.P, Math.Min(item.P + config.Speed * h, limit));
                if (lane < 3 && crossing[lane] == item && item.P - item.Length / 2 > config.BeltWidth / 2) crossing[lane] = null;
            }
            Work(lane, h);
        }
    }

    private void Work(int lane, double h)
    {
        var pallet = pallets[lane];
        foreach (var item in pallet) item.Transfer = Math.Min(1, item.Transfer + h / TransferTime);
        if (pallet.Count == PalletSize && pallet[^1].Transfer >= 1)
        {
            shipping[lane] += h;
            if (shipping[lane] < ShippingTime) return;
            shipping[lane] = 0;
            pallet.Clear();
            shipped++;
        }

        if (lanes[lane].Count == 0) return;
        var front = lanes[lane][0];
        if (front.P < design.LaneEnd(lane) - front.Length / 2 - 1e-6) return;
        if (service[lane] <= 0)
        {
            // 큰 물품일수록 확인과 포장에 시간이 더 걸린다.
            var volume = front.Kind.Length * front.Kind.Width * front.Kind.Height;
            service[lane] = config.Service * (0.75 + 0.5 * Math.Min(1, volume / 0.19));
        }
        service[lane] -= h;
        if (service[lane] > 0) return;
        if (pallet.Count == PalletSize || (pallet.Count > 0 && pallet[^1].Transfer < 1))
        {
            service[lane] = h;   // 적재 자리가 날 때까지 작업을 끝내지 못한다.
            return;
        }

        lanes[lane].RemoveAt(0);
        if (lane < 3 && crossing[lane] == front) crossing[lane] = null;
        var column = pallet.Count % 2;
        front.FromP = front.P;
        front.SlotSide = column == 0 ? -0.26 : 0.26;
        for (var i = column; i < pallet.Count; i += 2) front.SlotBase += pallet[i].Kind.Height;
        pallet.Add(front);
        laneDone[lane]++;
        done++;
        if (!front.Missed) sorted++;
        transit += Time - front.EnteredAt;
        finished.Enqueue(Time);
    }

    private void Record(double h)
    {
        for (var lane = 0; lane < Lanes; lane++)
        {
            var weight = Math.Min(1, h / 20);
            occupancy[lane] += (Math.Min(1, (double)lanes[lane].Count / Capacity(lane)) - occupancy[lane]) * weight;
            blocked[lane] += ((held[lane] ? 1 : 0) - blocked[lane]) * weight;
        }
        while (finished.TryPeek(out var time) && time < Time - 60) finished.Dequeue();
        if (Time < nextHistory) return;
        nextHistory = Time + 1;
        history.Enqueue([Throughput, .. lanes.Select(lane => (double)lane.Count), backlog.Count]);
        if (history.Count > HistoryLength) history.Dequeue();
    }

    private double Throughput => Time < 1 ? 0 : finished.Count * 60 / Math.Min(60, Time);

    public object Stats()
    {
        var worst = 0;
        for (var lane = 1; lane < Lanes; lane++)
        {
            if (occupancy[lane] + blocked[lane] * 2 > occupancy[worst] + blocked[worst] * 2) worst = lane;
        }
        var level = blocked[worst] > 0.04 ? "bad" : occupancy[worst] > 0.7 || backlog.Count > 2 ? "warn" : "good";
        var note = blocked[worst] > 0.04 ? $"레인 {worst + 1}이 가득 차 본선이 {blocked[worst]:P0} 멈춤"
            : occupancy[worst] > 0.7 ? $"레인 {worst + 1} 대기열 {occupancy[worst]:P0} 사용"
            : backlog.Count > 2 ? "투입구가 벨트 속도를 앞지름"
            : "흐름 원활";
        return new
        {
            time = Time, throughput = Throughput, entered, done, sorted, missed, rejected, shipped,
            missRate = Decided == 0 ? 0 : (double)missed / Decided,
            transit = done == 0 ? 0 : transit / done,
            wip = main.Count + lanes.Sum(lane => lane.Count),
            backlog = backlog.Count,
            lanes = Enumerable.Range(0, Lanes).Select(lane => new
            {
                queue = lanes[lane].Count, capacity = Capacity(lane), done = laneDone[lane],
                occupancy = occupancy[lane], blocked = blocked[lane], held = held[lane]
            }),
            bottleneck = new { lane = worst + 1, level, note },
            reasons, misses, history
        };
    }

    /// <summary>끝까지 보내졌거나 레인에 들어간 물품 수.</summary>
    private int Decided => entered - main.Count;

    /// <summary>
    /// 화면에 그릴 위치를 한 번에 돌려준다. 머리말은 이동량, 팔 3개, 출고 진행 4개, 레인 멈춤 4개, 판독 번호,
    /// 이어서 물품마다 번호·종류·x·y·z·회전·상태·레인·오분류 여부가 온다.
    /// </summary>
    public double[] Frame()
    {
        var count = main.Count + lanes.Sum(lane => lane.Count) + pallets.Sum(pallet => pallet.Count);
        var frame = new double[HeaderFields + count * ItemFields];
        frame[0] = travel;
        for (var k = 0; k < 3; k++) frame[1 + k] = arms[k];
        for (var lane = 0; lane < Lanes; lane++)
        {
            frame[4 + lane] = shipping[lane] / ShippingTime;
            frame[8 + lane] = held[lane] ? 1 : 0;
        }
        frame[12] = main.FindLast(item => item.Read)?.Id ?? 0;

        var at = HeaderFields;
        foreach (var item in main) Put(item, item.S, Design.BeltTop, 0, 0, item.Read ? 1 : 0);
        for (var lane = 0; lane < Lanes; lane++)
        {
            foreach (var item in lanes[lane])
            {
                var turn = lane == 3 ? 0 : Smooth(item.P / 0.55);
                Place(item, lane, item.P, 0, Design.BeltTop, turn, 2);
            }
            var shift = Smooth(shipping[lane] / ShippingTime) * 1.8;
            foreach (var item in pallets[lane])
            {
                // 들어 올리고, 옮기고, 내려놓는 세 구간.
                var across = Smooth((item.Transfer - 0.2) / 0.55);
                var top = 0.12 + item.SlotBase;
                var y = item.Transfer < 0.5
                    ? Design.BeltTop + 0.5 * Smooth(item.Transfer / 0.25)
                    : Design.BeltTop + 0.5 + (top - Design.BeltTop - 0.5) * Smooth((item.Transfer - 0.7) / 0.3);
                var p = item.FromP + (design.LaneEnd(lane) + 1.15 - item.FromP) * across + shift;
                Place(item, lane, p, item.SlotSide * across, y, 1, item.Transfer < 1 ? 3 : 4);
            }
        }
        return frame;

        void Place(Item item, int lane, double p, double side, double y, double turn, int state)
        {
            if (lane == 3) Put(item, design.End + p, y, side, 0, state);
            else
            {
                var direction = lane == 1 ? -1 : 1;
                Put(item, design.Diverter(lane) + side, y, direction * p, -direction * turn * Math.PI / 2, state);
            }
        }

        void Put(Item item, double x, double y, double z, double yaw, int state)
        {
            ReadOnlySpan<double> values = [item.Id, item.KindIndex, x, y, z, yaw, state, item.Lane + 1, item.Missed ? 1 : 0];
            values.CopyTo(frame.AsSpan(at));
            at += ItemFields;
        }
    }

    private static double Smooth(double t)
    {
        t = Math.Clamp(t, 0, 1);
        return t * t * (3 - 2 * t);
    }
}
