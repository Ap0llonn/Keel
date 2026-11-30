namespace Keel.Analyzer.Tests;

public class FlowBuilderTests
{
    // Shared solution types; method bodies under test go in class Svc (body starts on line 1 of Body()).
    private const string Prelude = """
        using System;
        using System.Collections.Generic;
        using System.Linq;
        using System.Threading.Tasks;
        namespace App;
        public class Order { }
        public class OrderDto { }
        public class Repo
        {
            public Task<Order> FindAsync(int id) => Task.FromResult(new Order());
            public void Save(Order o) { }
        }
        public static class Text
        {
            public static string Slugify(this string s) => s.Trim();
        }
        """;

    /// <summary>Wraps <paramref name="members"/> in class App.Svc after the prelude.</summary>
    private static InMemoryCompilation Compile(string members) => new(Prelude + "\n" + $$"""
        public class Svc
        {
            private readonly Repo _repo = new();
        {{members}}
        }
        """);

    /// <summary>1-based line in the compiled source of the first line containing <paramref name="needle"/>.</summary>
    private static int LineOf(InMemoryCompilation c, string needle)
    {
        var lines = c.Compilation.SyntaxTrees.Single().GetText().Lines;
        return lines.First(l => l.ToString().Contains(needle)).LineNumber + 1;
    }

    private static void AssertCode(StepFact s, bool notImplemented = false)
    {
        Assert.Equal("code", s.Kind);
        Assert.Null(s.Target);
        Assert.Empty(s.Implementations);
        Assert.False(s.Awaited);
        Assert.Empty(s.Context);
        Assert.Equal(notImplemented, s.NotImplemented);
    }

    private static void AssertCall(StepFact s, string typeId, string signature, bool awaited)
    {
        Assert.Equal("call", s.Kind);
        Assert.Equal(new TargetFact(typeId, signature), s.Target);
        Assert.Empty(s.Implementations);
        Assert.Equal(awaited, s.Awaited);
        Assert.Empty(s.Context);
        Assert.False(s.NotImplemented);
    }

    [Fact]
    public void Signature_UsesMinimalParameterTypes()
    {
        var c = Compile("    public void Find(int id, List<Order> xs) { }");
        Assert.Equal("Find(int, List<Order>)", Symbols.Signature(c.Method("App.Svc", "Find")));
    }

    [Fact]
    public void Signature_GenericMethodUsesOriginalDefinition()
    {
        var c = Compile("    public T Echo<T>(T x) => x;\n    public int Use() => Echo(1);");
        Assert.Equal("Echo(T)", Symbols.Signature(c.Method("App.Svc", "Echo")));
    }

    [Fact]
    public void AwaitedCall_IsCallNode()
    {
        var c = Compile("""
                public async Task<Order> Get(int id)
                {
                    var o = await _repo.FindAsync(id);
                    return o;
                }
            """);
        var flow = c.Flow("App.Svc", "Get")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Repo", "FindAsync(int)", awaited: true);
        var span = flow.Spans[flow.Steps[0].Span];
        Assert.Equal("var o = await _repo.FindAsync(id);", span.Text);
        Assert.Equal("Test.cs", span.File);
        Assert.Equal(LineOf(c, "var o = await"), span.StartLine);
        Assert.Equal(span.StartLine, span.EndLine);
        AssertCode(flow.Steps[1]);
    }

    [Fact]
    public void FrameworkCalls_AreCode()
    {
        var c = Compile("""
                public void Run(List<int> items)
                {
                    var xs = items.Where(x => x > 1).ToList();
                    Console.WriteLine(xs);
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        var step = Assert.Single(flow.Steps);
        AssertCode(step);
        var span = Assert.Single(flow.Spans);
        Assert.Equal(LineOf(c, "var xs ="), span.StartLine);
        Assert.Equal(LineOf(c, "Console.WriteLine"), span.EndLine);
        Assert.Equal("var xs = items.Where(x => x > 1).ToList();\nConsole.WriteLine(xs);", span.Text);
    }

    [Fact]
    public void NestedCalls_InnermostFirst()
    {
        var c = Compile("""
                public OrderDto ToDto(Order o) => new OrderDto();
                public async Task<OrderDto> Get(int id)
                {
                    return ToDto(await _repo.FindAsync(id));
                }
            """);
        var flow = c.Flow("App.Svc", "Get")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Repo", "FindAsync(int)", awaited: true);
        AssertCall(flow.Steps[1], "App.Svc", "ToDto(Order)", awaited: false);
        Assert.Equal(flow.Steps[0].Span, flow.Steps[1].Span);
        Assert.Single(flow.Spans);
    }

    [Fact]
    public void CodeMerging_SplitsAroundCalls()
    {
        var c = Compile("""
                public void Run()
                {
                    var o = new Order();
                    Console.WriteLine(o);
                    _repo.Save(o);
                    Console.WriteLine("done");
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        Assert.Equal(3, flow.Steps.Count);
        AssertCode(flow.Steps[0]);
        AssertCall(flow.Steps[1], "App.Repo", "Save(Order)", awaited: false);
        AssertCode(flow.Steps[2]);
        Assert.Equal([0, 1, 2], flow.Steps.Select(s => s.Span));
        Assert.Equal("var o = new Order();\nConsole.WriteLine(o);", flow.Spans[0].Text);
        Assert.Equal("_repo.Save(o);", flow.Spans[1].Text);
        Assert.Equal("Console.WriteLine(\"done\");", flow.Spans[2].Text);
    }

    [Fact]
    public void ExpressionBody_IsOneStatement()
    {
        var c = Compile("    public Order Make() => new Order();");
        var flow = c.Flow("App.Svc", "Make")!;
        AssertCode(Assert.Single(flow.Steps));
        Assert.Equal("new Order()", Assert.Single(flow.Spans).Text);
    }

    [Fact]
    public void ObjectCreation_IsCode()
    {
        var c = Compile("""
                public Order Make()
                {
                    return new Order();
                }
            """);
        AssertCode(Assert.Single(c.Flow("App.Svc", "Make")!.Steps));
    }

    [Fact]
    public void NotImplemented_SingleFlaggedCode()
    {
        var c = Compile("""
                public void Todo()
                {
                    throw new NotImplementedException();
                }
            """);
        var flow = c.Flow("App.Svc", "Todo")!;
        AssertCode(Assert.Single(flow.Steps), notImplemented: true);
    }

    [Fact]
    public void AbstractMethod_HasNoFlow()
    {
        var c = new InMemoryCompilation("public abstract class Base { public abstract void Run(); }");
        Assert.Null(FlowBuilder.Build(c.Method("Base", "Run"), c.Compilation, InMemoryCompilation.RepoRoot, c.SolutionIds));
    }

    [Fact]
    public void ExtensionMethodInSolution_IsCall()
    {
        var c = Compile("    public string Clean(string x) => x.Slugify();");
        var flow = c.Flow("App.Svc", "Clean")!;
        AssertCall(Assert.Single(flow.Steps), "App.Text", "Slugify(string)", awaited: false);
    }
}
