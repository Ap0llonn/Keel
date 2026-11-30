using Microsoft.CodeAnalysis;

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
            public Task<bool> ExistsAsync(int id) => Task.FromResult(true);
            public Task<List<int>> ListAsync() => Task.FromResult(new List<int>());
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

    private static TagFact Tag(string kind, string label) => new(kind, label);

    private static void AssertCode(StepFact s, bool notImplemented = false, params TagFact[] context)
    {
        Assert.Equal("code", s.Kind);
        Assert.Null(s.Target);
        Assert.Empty(s.Implementations);
        Assert.False(s.Awaited);
        Assert.Equal(context, s.Context);
        Assert.Equal(notImplemented, s.NotImplemented);
    }

    private static void AssertCall(StepFact s, string typeId, string signature, bool awaited, params TagFact[] context)
    {
        Assert.Equal("call", s.Kind);
        Assert.Equal(new TargetFact(typeId, signature), s.Target);
        Assert.Empty(s.Implementations);
        Assert.Equal(awaited, s.Awaited);
        Assert.Equal(context, s.Context);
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
        Assert.Equal("Echo<T>(T)", Symbols.Signature(c.Method("App.Svc", "Echo")));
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

    [Fact]
    public void If_TagsInnerSteps()
    {
        var c = Compile("""
                public void Log() { }
                public Order? Run(Order? o)
                {
                    if (o is null)
                    {
                        Log();
                        return null;
                    }
                    _repo.Save(o);
                    return o;
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        var ifTag = Tag("if", "if o is null");
        Assert.Equal(4, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Log()", awaited: false, ifTag);
        AssertCode(flow.Steps[1], false, ifTag);
        Assert.Equal("return null;", flow.Spans[flow.Steps[1].Span].Text);
        AssertCall(flow.Steps[2], "App.Repo", "Save(Order)", awaited: false);
        AssertCode(flow.Steps[3]);
    }

    [Fact]
    public void Else_TagsElseBranch()
    {
        var c = Compile("""
                public void Log() { }
                public void Run(bool a)
                {
                    if (a) Log();
                    else
                    {
                        Log();
                        a = false;
                    }
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        Assert.Equal(3, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Log()", awaited: false, Tag("if", "if a"));
        AssertCall(flow.Steps[1], "App.Svc", "Log()", awaited: false, Tag("else", "else"));
        AssertCode(flow.Steps[2], false, Tag("else", "else"));
    }

    [Fact]
    public void NestedLoopInTry_StacksTags()
    {
        var c = Compile("""
                public void Process(int i) { }
                public void Fail() { }
                public void Run(List<int> items)
                {
                    try
                    {
                        foreach (var i in items)
                        {
                            Process(i);
                        }
                    }
                    catch (Exception)
                    {
                        Fail();
                    }
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Process(int)", awaited: false, Tag("try", "try"), Tag("loop", "foreach i in items"));
        AssertCall(flow.Steps[1], "App.Svc", "Fail()", awaited: false, Tag("catch", "catch Exception"));
    }

    [Fact]
    public void HeaderCall_BeforeBlockWithOuterContext()
    {
        var c = Compile("""
                public void Go() { }
                public IDisposable Open() => null!;
                public bool Next() => false;
                public int Pick() => 0;
                public bool IsFatal(Exception e) => true;
                public async Task If(int id)
                {
                    if (await _repo.ExistsAsync(id))
                    {
                        Go();
                    }
                }
                public async Task Loop()
                {
                    foreach (var x in await _repo.ListAsync())
                    {
                        Go();
                    }
                }
                public void Use()
                {
                    using (var c = Open())
                    {
                        Go();
                    }
                }
                public void While()
                {
                    while (Next())
                    {
                        Go();
                    }
                }
                public void Switch()
                {
                    switch (Pick())
                    {
                        case 1:
                            Go();
                            break;
                    }
                }
                public void Catch()
                {
                    try { Go(); }
                    catch (Exception e) when (IsFatal(e))
                    {
                        Go();
                    }
                }
            """);

        void AssertHeader(FlowFact flow, StepFact step, string text)
        {
            var span = flow.Spans[step.Span];
            Assert.Equal(text, span.Text);
            Assert.Equal(LineOf(c, text), span.StartLine);
            Assert.Equal(span.StartLine, span.EndLine);
        }

        var flow = c.Flow("App.Svc", "If")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Repo", "ExistsAsync(int)", awaited: true);
        AssertHeader(flow, flow.Steps[0], "if (await _repo.ExistsAsync(id))");
        AssertCall(flow.Steps[1], "App.Svc", "Go()", awaited: false, Tag("if", "if await _repo.ExistsAsync(id)"));

        flow = c.Flow("App.Svc", "Loop")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Repo", "ListAsync()", awaited: true);
        AssertHeader(flow, flow.Steps[0], "foreach (var x in await _repo.ListAsync())");
        AssertCall(flow.Steps[1], "App.Svc", "Go()", awaited: false, Tag("loop", "foreach x in await _repo.ListAsync()"));

        flow = c.Flow("App.Svc", "Use")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Open()", awaited: false);
        AssertHeader(flow, flow.Steps[0], "using (var c = Open())");
        AssertCall(flow.Steps[1], "App.Svc", "Go()", awaited: false, Tag("using", "using var c = Open()"));

        flow = c.Flow("App.Svc", "While")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Next()", awaited: false);
        AssertHeader(flow, flow.Steps[0], "while (Next())");
        AssertCall(flow.Steps[1], "App.Svc", "Go()", awaited: false, Tag("loop", "while Next()"));

        flow = c.Flow("App.Svc", "Switch")!;
        Assert.Equal(3, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Pick()", awaited: false);
        AssertHeader(flow, flow.Steps[0], "switch (Pick())");
        AssertCall(flow.Steps[1], "App.Svc", "Go()", awaited: false, Tag("switch", "case 1"));
        AssertCode(flow.Steps[2], false, Tag("switch", "case 1"));

        flow = c.Flow("App.Svc", "Catch")!;
        Assert.Equal(3, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Svc", "Go()", awaited: false, Tag("try", "try"));
        AssertCall(flow.Steps[1], "App.Svc", "IsFatal(Exception)", awaited: false);
        AssertHeader(flow, flow.Steps[1], "catch (Exception e) when (IsFatal(e))");
        AssertCall(flow.Steps[2], "App.Svc", "Go()", awaited: false, Tag("catch", "catch Exception"));
    }

    [Fact]
    public void Lambda_TaggedInALambda()
    {
        var c = Compile("""
                public void Process(int i) { }
                public void Run(List<int> items)
                {
                    items.ForEach(i => Process(i));
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        AssertCall(Assert.Single(flow.Steps), "App.Svc", "Process(int)", awaited: false, Tag("lambda", "in a lambda"));
    }

    [Fact]
    public void MethodGroup_IsCallTaggedPassedTo()
    {
        var c = Compile("""
                public OrderDto ToDto(Order o) => new OrderDto();
                public List<OrderDto> All(List<Order> orders) => orders.Select(ToDto).ToList();
            """);
        var flow = c.Flow("App.Svc", "All")!;
        AssertCall(Assert.Single(flow.Steps), "App.Svc", "ToDto(Order)", awaited: false, Tag("lambda", "passed to Select"));
    }

    [Fact]
    public void Conditional_Labels()
    {
        var c = Compile("""
                public OrderDto ToDto(Order o) => new OrderDto();
                public int F() => 1;
                public int G() => 2;
                public void Run() { }
                public Order Make() => new Order();
                public OrderDto? Map(Order? o)
                {
                    return o is null ? null : ToDto(o);
                }
                public int Choose(bool a) => a ? F() : G();
                public void Call(Svc? x) => x?.Run();
                public Order Get(Order? y) => y ?? Make();
            """);
        AssertCall(Assert.Single(c.Flow("App.Svc", "Map")!.Steps), "App.Svc", "ToDto(Order)", awaited: false,
            Tag("conditional", "unless o is null"));
        var choose = c.Flow("App.Svc", "Choose")!;
        Assert.Equal(2, choose.Steps.Count);
        AssertCall(choose.Steps[0], "App.Svc", "F()", awaited: false, Tag("conditional", "when a"));
        AssertCall(choose.Steps[1], "App.Svc", "G()", awaited: false, Tag("conditional", "unless a"));
        AssertCall(Assert.Single(c.Flow("App.Svc", "Call")!.Steps), "App.Svc", "Run()", awaited: false,
            Tag("conditional", "if x not null"));
        AssertCall(Assert.Single(c.Flow("App.Svc", "Get")!.Steps), "App.Svc", "Make()", awaited: false,
            Tag("conditional", "if y is null"));
    }

    [Fact]
    public void LocalFunction_StepsAtDeclaration()
    {
        var c = Compile("""
                public int Convert(Order o) => 1;
                public void Run(Order o)
                {
                    _repo.Save(o);
                    int Map(Order x) => Convert(x);
                    var n = Map(o);
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        Assert.Equal(3, flow.Steps.Count);
        AssertCall(flow.Steps[0], "App.Repo", "Save(Order)", awaited: false);
        AssertCall(flow.Steps[1], "App.Svc", "Convert(Order)", awaited: false, Tag("local", "local function Map"));
        AssertCode(flow.Steps[2]);
        Assert.Equal("var n = Map(o);", flow.Spans[flow.Steps[2].Span].Text);
    }

    [Fact]
    public void LongLabel_Trimmed()
    {
        var name = new string('a', 60);
        var c = Compile($$"""
                public void Log() { }
                public void Run(bool {{name}})
                {
                    if ({{name}}) Log();
                }
            """);
        var label = Assert.Single(Assert.Single(c.Flow("App.Svc", "Run")!.Steps).Context).Label;
        Assert.Equal(40, label.Length);
        Assert.Equal("if " + new string('a', 36) + "…", label);
    }

    [Fact]
    public void HugeStatement_CappedAt200Lines()
    {
        // var xs = new[] / { / 247 entries / }; → a 250-line statement.
        var body = "var xs = new[]\n    {\n" + string.Concat(Enumerable.Repeat("        1,\n", 247)) + "    };";
        var c = Compile("    public void Run()\n    {\n    " + body + "\n    }");
        var flow = c.Flow("App.Svc", "Run")!;
        AssertCode(Assert.Single(flow.Steps));
        var span = Assert.Single(flow.Spans);
        Assert.Equal(249, span.EndLine - span.StartLine);
        var lines = span.Text.Split('\n');
        Assert.Equal(201, lines.Length);
        Assert.Equal("…", lines[^1]);
        Assert.Equal("var xs = new[]", lines[0]);
    }

    /// <summary>The single call step of <c>typeName.methodName</c>: its target and implementations.</summary>
    private static StepFact SingleCall(InMemoryCompilation c, string typeName, string methodName, string typeId, string signature)
    {
        var step = Assert.Single(c.Flow(typeName, methodName)!.Steps);
        Assert.Equal("call", step.Kind);
        Assert.Equal(new TargetFact(typeId, signature), step.Target);
        return step;
    }

    [Fact]
    public void ClosedGeneric_OnlyMatchingImplementation()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public class Order { }
            public class User { }
            public interface IRepo<T> { T Find(T x); }
            public class OrderRepo : IRepo<Order> { public Order Find(Order x) => x; }
            public class UserRepo : IRepo<User> { public User Find(User x) => x; }
            public class GenericRepo<T> : IRepo<T> { public T Find(T x) => x; }
            public class Use { private readonly IRepo<Order> r = null!; public void M(Order o) => r.Find(o); }
            public class Svc<T> { private readonly IRepo<T> r = null!; public void M(T x) => r.Find(x); }
            """);
        Assert.Equal(
            [new TargetFact("App.OrderRepo", "Find(Order)")],
            SingleCall(c, "App.Use", "M", "App.IRepo`1", "Find(T)").Implementations);
        Assert.Empty(SingleCall(c, "App.Svc`1", "M", "App.IRepo`1", "Find(T)").Implementations);
    }

    [Fact]
    public void InheritedImplementation_DeclaringType()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public interface IRepo { void Find(int id); }
            public class Base { public void Find(int id) { } }
            public class Derived : Base, IRepo { }
            public class Use { private readonly IRepo r = null!; public void M() => r.Find(1); }
            """);
        Assert.Equal(
            [new TargetFact("App.Base", "Find(int)")],
            SingleCall(c, "App.Use", "M", "App.IRepo", "Find(int)").Implementations);
    }

    [Fact]
    public void VirtualCall_ListsOverrides()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public abstract class Shape { public abstract double Area(); }
            public class Square : Shape { public override double Area() => 2; }
            public class Circle : Shape { public override double Area() => 1; }
            public class Use { public double M(Shape s) => s.Area(); }
            """);
        Assert.Equal(
            [new TargetFact("App.Circle", "Area()"), new TargetFact("App.Square", "Area()")],
            SingleCall(c, "App.Use", "M", "App.Shape", "Area()").Implementations);
    }

    [Fact]
    public void ExplicitInterfaceImplementation_NotListed()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public interface IRepo { void Find(int id); }
            public class Repo : IRepo { void IRepo.Find(int id) { } }
            public class Use { private readonly IRepo r = null!; public void M() => r.Find(1); }
            """);
        // Explicit implementations are not in the type's methods: listing them would be a dangling drill target.
        Assert.Empty(SingleCall(c, "App.Use", "M", "App.IRepo", "Find(int)").Implementations);
    }

    [Fact]
    public void Implementations_FollowReceiverType()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public interface IEntityRepo { void Save(); IUserRepo Next(); }
            public interface IOrderRepo : IEntityRepo { }
            public interface IUserRepo : IEntityRepo { void G(); }
            public class OrderRepo : IOrderRepo { public void Save() { } public IUserRepo Next() => null!; }
            public class UserRepo : IUserRepo { public void Save() { } public IUserRepo Next() => this; public void G() { } }
            public class Use
            {
                private readonly IOrderRepo o = null!;
                private readonly IEntityRepo e = null!;
                public void Order() => o.Save();
                public void Any() => e.Save();
                public void Maybe(IOrderRepo? x) => x?.Save();
                public void Chain(IOrderRepo? x) => x?.Next()?.G();
            }
            """);
        Assert.Equal(
            [new TargetFact("App.OrderRepo", "Save()")],
            SingleCall(c, "App.Use", "Order", "App.IEntityRepo", "Save()").Implementations);
        Assert.Equal(
            [new TargetFact("App.OrderRepo", "Save()"), new TargetFact("App.UserRepo", "Save()")],
            SingleCall(c, "App.Use", "Any", "App.IEntityRepo", "Save()").Implementations);
        Assert.Equal(
            [new TargetFact("App.OrderRepo", "Save()")],
            SingleCall(c, "App.Use", "Maybe", "App.IEntityRepo", "Save()").Implementations);

        // x?.Next()?.G() nests as CondAccess(x, CondAccess(.Next(), .G())): Next's receiver is x, G's is Next().
        var chain = c.Flow("App.Use", "Chain")!;
        Assert.Equal(2, chain.Steps.Count);
        Assert.Equal(new TargetFact("App.IEntityRepo", "Next()"), chain.Steps[0].Target);
        Assert.Equal([new TargetFact("App.OrderRepo", "Next()")], chain.Steps[0].Implementations);
        Assert.Equal(new TargetFact("App.IUserRepo", "G()"), chain.Steps[1].Target);
        Assert.Equal([new TargetFact("App.UserRepo", "G()")], chain.Steps[1].Implementations);
    }

    [Fact]
    public void BaseCall_NoImplementations()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public class Shape { public virtual double Area() => 0; }
            public class Circle : Shape { public override double Area() => 1; }
            public class Square : Shape { public override double Area() => base.Area() + 1; }
            public class Use { public double M(Shape s) => s.Area(); }
            """);
        Assert.Empty(SingleCall(c, "App.Square", "Area", "App.Shape", "Area()").Implementations);
        // Shape is concrete: a Shape receiver may run Shape's own body.
        Assert.Equal(
            [new TargetFact("App.Circle", "Area()"), new TargetFact("App.Shape", "Area()"), new TargetFact("App.Square", "Area()")],
            SingleCall(c, "App.Use", "M", "App.Shape", "Area()").Implementations);
    }

    [Fact]
    public void ImplementationThroughAbstractOrVirtualBase()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public interface IR { void F(); }
            public abstract class RBase : IR { public abstract void F(); }
            public class R1 : RBase { public override void F() { } }
            public class VBase : IR { public virtual void F() { } }
            public class V1 : VBase { public override void F() { } }
            public class Use { private readonly IR r = null!; public void M() => r.F(); }
            """);
        Assert.Equal(
            [new TargetFact("App.R1", "F()"), new TargetFact("App.V1", "F()"), new TargetFact("App.VBase", "F()")],
            SingleCall(c, "App.Use", "M", "App.IR", "F()").Implementations);
    }

    [Fact]
    public void Constructor_FlowOnlyWhenDoingWork()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public interface IRepo { void Warm(); }
            public class Assigns { private readonly IRepo _r; public Assigns(IRepo r) => _r = r; }
            public class AssignsThis { private IRepo R { get; } public AssignsThis(IRepo r) { this.R = r; } }
            public class Works
            {
                private readonly IRepo _r;
                public Works() { _r = null!; }
                public Works(IRepo r) { _r = r; r.Warm(); }
            }
            public record Rec(IRepo R) { public Rec(IRepo r, int n) : this(r) { R.Warm(); } }
            """);
        Assert.Null(c.ConstructorFlow("App.Assigns"));
        Assert.Null(c.ConstructorFlow("App.AssignsThis"));
        Assert.Null(c.ConstructorFlow("App.Rec"));

        var ctor = c.Type("App.Works").InstanceConstructors.Single(m => m.Parameters.Length == 1);
        Assert.Equal(".ctor(IRepo)", Symbols.Signature(ctor));
        var flow = c.ConstructorFlow("App.Works")!;
        Assert.Equal(2, flow.Steps.Count);
        AssertCode(flow.Steps[0]);
        AssertCall(flow.Steps[1], "App.IRepo", "Warm()", awaited: false);
        Assert.Equal("r.Warm();", flow.Spans[flow.Steps[1].Span].Text);
    }

    [Fact]
    public void VirtualCall_SingleOverride_ListsBaseBody()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public class Shape { public virtual double Area() => 0; }
            public class Circle : Shape { public override double Area() => 1; }
            public class Use { public double M(Shape s) => s.Area(); }
            """);
        Assert.Equal(
            [new TargetFact("App.Circle", "Area()"), new TargetFact("App.Shape", "Area()")],
            SingleCall(c, "App.Use", "M", "App.Shape", "Area()").Implementations);
    }

    [Fact]
    public void VirtualCall_OnOverride_ListsItsOwnBodyAndSubOverrides()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public abstract class B { public abstract void F(); }
            public class D : B { public override void F() { } }
            public class E : D { public override void F() { } }
            public class G : D { }
            public class Use { public void M(D d) => d.F(); public void N(B b) => b.F(); }
            """);
        Assert.Equal(
            [new TargetFact("App.D", "F()"), new TargetFact("App.E", "F()")],
            SingleCall(c, "App.Use", "M", "App.D", "F()").Implementations);
        Assert.Equal(
            [new TargetFact("App.D", "F()"), new TargetFact("App.E", "F()")],
            SingleCall(c, "App.Use", "N", "App.B", "F()").Implementations);
    }

    [Fact]
    public void Signature_DistinguishesGenericArityAndRefKinds()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public class K
            {
                public T Get<T>(string k) => default!;
                public object Get(string k) => null!;
                public TValue Map<TKey, TValue>(TKey k) => default!;
                public void R(ref int x) { }
                public void R(int x) { }
                public void S(out int x) { x = 0; }
                public void I(in int x) { }
                public int Count() => 0;
            }
            """);
        var sigs = c.Type("App.K").GetMembers().OfType<IMethodSymbol>()
            .Where(m => m.MethodKind == MethodKind.Ordinary).Select(Symbols.Signature).ToList();
        Assert.Equal(
            ["Get<T>(string)", "Get(string)", "Map<TKey, TValue>(TKey)", "R(ref int)", "R(int)", "S(out int)", "I(in int)", "Count()"],
            sigs);
    }

    [Fact]
    public void ExternLocalFunction_IsCode()
    {
        var c = new InMemoryCompilation("""
            using System.Runtime.InteropServices;
            namespace App;
            public class Use { public void M() { G(); [DllImport("x")] static extern int G(); } }
            """);
        var flow = c.Flow("App.Use", "M")!;
        Assert.NotEmpty(flow.Steps);
        Assert.All(flow.Steps, s => Assert.Equal("code", s.Kind));
    }

    [Fact]
    public void Guarded_ThrowingWalkYieldsNullAndDiagnostic()
    {
        var c = Compile("    public void Run() { }");
        var diagnostics = new List<string>();
        var flow = FlowBuilder.Guarded(c.Method("App.Svc", "Run"), () => throw new InvalidOperationException("boom"), diagnostics);
        Assert.Null(flow);
        Assert.Equal(["Warning: no flow for App.Svc.Run(): boom"], diagnostics);

        Assert.NotNull(FlowBuilder.Guarded(c.Method("App.Svc", "Run"), () => c.Flow("App.Svc", "Run"), diagnostics));
        Assert.Single(diagnostics);
    }

    [Fact]
    public void Constructor_NullGuardsAreNotWork()
    {
        var c = new InMemoryCompilation("""
            using System;
            namespace App;
            public interface IRepo { }
            public class Coalesce { private readonly IRepo _r; public Coalesce(IRepo r) { _r = r ?? throw new ArgumentNullException(nameof(r)); } }
            public class ThrowIfNull { private readonly IRepo _r; public ThrowIfNull(IRepo r) { ArgumentNullException.ThrowIfNull(r); _r = r; } }
            """);
        Assert.Null(c.ConstructorFlow("App.Coalesce"));
        Assert.Null(c.ConstructorFlow("App.ThrowIfNull"));
    }

    [Fact]
    public void RecordSynthesizedMembers_AreCode()
    {
        var c = new InMemoryCompilation("""
            namespace App;
            public record Dto(int Id);
            public class Use { public string M(Dto d) => d.ToString(); }
            """);
        AssertCode(Assert.Single(c.Flow("App.Use", "M")!.Steps));
    }

    [Fact]
    public void UntaggedBlocks_SplitCodeRuns()
    {
        var c = Compile("""
                private readonly object _gate = new();
                public void Save() { }
                public void Run()
                {
                    var a = 1;
                    lock (_gate) { var b = 2; Save(); }
                    { var c = 3; }
                    var d = 4;
                }
            """);
        var flow = c.Flow("App.Svc", "Run")!;
        Assert.Equal(
            ["var a = 1;", "var b = 2;", "Save();", "var c = 3;", "var d = 4;"],
            flow.Steps.Select(s => flow.Spans[s.Span].Text));
        AssertCall(flow.Steps[2], "App.Svc", "Save()", awaited: false);
    }

    private static readonly System.Text.Json.JsonSerializerOptions Camel = new()
    {
        PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
        WriteIndented = false,
    };

    [Fact]
    public void Serialize_OmitsDispatchedWhenNull()
    {
        var step = new StepFact("code", null, new List<TargetFact>(), false, 0, new List<TagFact>(), false);
        var json = System.Text.Json.JsonSerializer.Serialize(step, Camel);
        Assert.DoesNotContain("\"dispatched\"", json);
        Assert.Contains("\"target\":null", json);
    }

    [Fact]
    public void Serialize_WritesDispatchedWhenTrue()
    {
        var step = new StepFact("call", null, new List<TargetFact>(), false, 0, new List<TagFact>(), false, true);
        var json = System.Text.Json.JsonSerializer.Serialize(step, Camel);
        Assert.Contains("\"dispatched\":true", json);
    }
}
