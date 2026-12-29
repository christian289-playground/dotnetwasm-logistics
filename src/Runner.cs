using System.Globalization;
using System.Reflection;
using System.Reflection.Metadata;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace Logistics;

/// <summary>전용 Web Worker 안에서 사용자의 제어 코드를 컴파일하고 부른다.</summary>
public static partial class Runner
{
    private const int MaxDiagnostics = 30;
    private const int MaxOutput = 4_000;

    private static readonly CSharpParseOptions ParseOptions = new(LanguageVersion.Latest);

    // 별도 구문 트리에 두어 사용자 코드의 줄 번호가 밀리지 않게 한다.
    private static readonly SyntaxTree GlobalUsings = CSharpSyntaxTree.ParseText(
        """
        global using System;
        global using System.Collections.Generic;
        global using System.Linq;
        global using Logistics;
        """,
        ParseOptions);

    // 작업자에는 스레드가 하나뿐이므로 concurrentBuild를 끈다.
    private static readonly CSharpCompilationOptions CompilationOptions = new(
        OutputKind.DynamicallyLinkedLibrary,
        optimizationLevel: OptimizationLevel.Release,
        concurrentBuild: false,
        nullableContextOptions: NullableContextOptions.Enable);

    private static readonly MetadataReference[] References = LoadReferences(
        "System.Private.CoreLib", "System.Runtime", "System.Console", "System.Linq",
        "System.Collections", "System.Collections.Immutable", "System.Memory", "System.Text.RegularExpressions");

    private static Type? controllerType;
    private static Controller? controller;
    private static int submission;

    private sealed record DecisionRequest(Parcel Item, LineState Line);

    [JSExport]
    public static void Initialize()
    {
        // 인터프리터에서는 컴파일러의 첫 실행이 느리므로 준비 단계에서 미리 한 번 거친다.
        using var image = new MemoryStream();
        var result = CreateCompilation(new RuleController([], 1).ToSource()).Emit(image);
        if (!result.Success) throw new InvalidOperationException(string.Join('\n', result.Diagnostics));
    }

    /// <summary>컴파일만 하고 실행하지 않는다. 실패하면 이전에 적용한 제어기를 그대로 둔다.</summary>
    [JSExport]
    public static string Compile(string source)
    {
        var compilation = CreateCompilation(source);
        using var image = new MemoryStream();
        var result = compilation.Emit(image);
        var diagnostics = result.Diagnostics
            .Where(diagnostic => diagnostic.Severity >= DiagnosticSeverity.Warning)
            .OrderByDescending(diagnostic => diagnostic.Severity)
            .ThenBy(diagnostic => diagnostic.Location.SourceSpan.Start)
            .Take(MaxDiagnostics)
            .Select(Describe)
            .ToList();
        var ok = false;
        if (result.Success)
        {
            var types = Assembly.Load(image.ToArray()).GetTypes()
                .Where(type => !type.IsAbstract && type.IsSubclassOf(typeof(Controller))).ToArray();
            ok = types.Length == 1 && types[0].GetConstructor(Type.EmptyTypes) is not null;
            if (ok) controllerType = types[0];
            else diagnostics.Insert(0, new(true, 0, 0, "Controller를 상속하고 매개변수 없는 공개 생성자가 있는 클래스를 하나만 작성하세요."));
        }
        return Json.Write(new { ok, diagnostics });
    }

    /// <summary>제어기를 새로 만든다. 여기서부터 사용자 코드가 실행된다.</summary>
    [JSExport]
    public static string Start() => Guard(() =>
    {
        controller = Create();
        return 0;
    });

    [JSExport]
    public static string Decide(string request) => Guard(() =>
    {
        var (item, line) = System.Text.Json.JsonSerializer.Deserialize<DecisionRequest>(request, Json.Options)!;
        var lane = controller!.Route(item, line);
        return lane is >= 1 and <= Simulation.Lanes ? lane
            : throw new InvalidOperationException($"Route가 {lane}을 돌려주었습니다. 1~4만 사용할 수 있습니다.");
    });

    /// <summary>같은 조건으로 가상 시간을 한꺼번에 돌린다. 시험용 제어기는 새로 만들어 화면의 상태와 섞지 않는다.</summary>
    [JSExport]
    public static string Trial(string config, double seconds, bool user) => Guard(() =>
    {
        var simulation = new Simulation(Config.Parse(config), user ? Create() : null);
        simulation.Run(seconds, 1 / 30d);
        return simulation.Stats();
    });

    private static Controller Create() =>
        (Controller)controllerType!.GetConstructor(Type.EmptyTypes)!.Invoke(BindingFlags.DoNotWrapExceptions, null, null, null);

    private static string Guard<T>(Func<T> action)
    {
        var output = new CappedWriter();
        Console.SetOut(output);
        try
        {
            return Json.Write(new { value = action(), output = output.ToString() });
        }
        catch (Exception exception)
        {
            return Json.Write(new { error = $"{exception.GetType().Name}: {exception.Message}", output = output.ToString() });
        }
        finally
        {
            Console.SetOut(TextWriter.Null);
        }
    }

    private static CSharpCompilation CreateCompilation(string source) => CSharpCompilation.Create(
        $"Submission{++submission}",
        [GlobalUsings, CSharpSyntaxTree.ParseText(source, ParseOptions, path: "MyController.cs")],
        References,
        CompilationOptions);

    private sealed record Message(bool Error, int Line, int Column, string Text);

    private static Message Describe(Diagnostic diagnostic)
    {
        var start = diagnostic.Location.GetLineSpan().StartLinePosition;
        var (line, column) = diagnostic.Location.IsInSource ? (start.Line + 1, start.Character + 1) : (0, 0);
        return new(diagnostic.Severity == DiagnosticSeverity.Error, line, column,
            $"{diagnostic.Id}: {diagnostic.GetMessage(CultureInfo.InvariantCulture)}");
    }

    private static MetadataReference[] LoadReferences(params ReadOnlySpan<string> roots)
    {
        var pending = new Stack<AssemblyName>();
        foreach (var root in roots) pending.Push(new AssemblyName(root));

        // 참조 누락(CS0012)이 생기지 않도록 의존 어셈블리까지 모두 포함한다.
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var references = new List<MetadataReference> { ToReference(typeof(Controller).Assembly) };
        while (pending.TryPop(out var name))
        {
            if (!seen.Add(name.Name!)) continue;
            var assembly = Assembly.Load(name);
            references.Add(ToReference(assembly));
            foreach (var dependency in assembly.GetReferencedAssemblies()) pending.Push(dependency);
        }
        return [.. references];
    }

    private static unsafe MetadataReference ToReference(Assembly assembly)
    {
        // 브라우저에는 DLL 파일 경로가 없으므로 런타임이 이미 올려 둔 메타데이터를 그대로 참조한다.
        if (!assembly.TryGetRawMetadata(out var blob, out var length))
            throw new InvalidOperationException($"{assembly.GetName().Name}의 메타데이터를 읽을 수 없습니다.");
        return AssemblyMetadata.Create(ModuleMetadata.CreateFromMetadata((IntPtr)blob, length)).GetReference();
    }

    /// <summary>한 번 호출하는 동안의 콘솔 출력을 앞부분만 모은다.</summary>
    private sealed class CappedWriter : TextWriter
    {
        private readonly StringBuilder text = new();

        public override Encoding Encoding => Encoding.UTF8;

        public override void Write(char value)
        {
            if (text.Length < MaxOutput) text.Append(value);
        }

        public override string ToString() => text.ToString();
    }
}
