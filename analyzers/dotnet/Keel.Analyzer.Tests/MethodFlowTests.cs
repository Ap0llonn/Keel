using System.Text.Json;
using Keel.Analyzer;

namespace Keel.Analyzer.Tests;

[Collection("CleanApi")]
public class MethodFlowTests(CleanApiFixture f)
{
    private const string Sup = "CleanApi.Application.Supervisors.";
    private const string Abs = "CleanApi.Application.Abstractions.";
    private const string Repos = "CleanApi.Infrastructure.Repositories.";

    private FlowFact Flow(string typeId, string signature) =>
        f.Type(typeId).Methods.Single(m => m.Signature == signature).Flow!;

    private static void AssertCall(
        StepFact s, string typeId, string signature, bool awaited, TargetFact[] implementations, params TagFact[] context)
    {
        Assert.Equal("call", s.Kind);
        Assert.Equal(new TargetFact(typeId, signature), s.Target);
        Assert.Equal(implementations, s.Implementations);
        Assert.Equal(awaited, s.Awaited);
        Assert.Equal(context, s.Context);
        Assert.False(s.NotImplemented);
    }

    private static void AssertCode(FlowFact flow, StepFact s, string text)
    {
        Assert.Equal("code", s.Kind);
        Assert.Null(s.Target);
        Assert.Empty(s.Implementations);
        Assert.Empty(s.Context);
        Assert.Equal(text, flow.Spans[s.Span].Text);
    }

    [Fact]
    public void GetAsync_InterfaceCallResolvedAcrossProjects()
    {
        var flow = Flow(Sup + "OrderSupervisor", "GetAsync(int)");
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], Abs + "IOrderRepository", "FindAsync(int)", awaited: true,
            [new TargetFact(Repos + "OrderRepository", "FindAsync(int)")]);
        AssertCall(flow.Steps[1], Sup + "OrderSupervisor", "ToDto(Order)", awaited: false, [],
            new TagFact("conditional", "unless o is null"));
    }

    [Fact]
    public void ListAsync_MethodGroupPassedToSelect()
    {
        var flow = Flow(Sup + "OrderSupervisor", "ListAsync()");
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], Abs + "IOrderRepository", "ListAsync()", awaited: true,
            [new TargetFact(Repos + "OrderRepository", "ListAsync()")]);
        AssertCall(flow.Steps[1], Sup + "OrderSupervisor", "ToDto(Order)", awaited: false, [],
            new TagFact("lambda", "passed to Select"));
    }

    [Fact]
    public void CreateAsync_CallThenCode()
    {
        var flow = Flow(Sup + "OrderSupervisor", "CreateAsync(OrderDto)");
        Assert.Equal(2, flow.Steps.Count);
        AssertCall(flow.Steps[0], Abs + "IOrderRepository", "CreateAsync(Order)", awaited: true,
            [new TargetFact(Repos + "OrderRepository", "CreateAsync(Order)")]);
        AssertCode(flow, flow.Steps[1], "return dto with { Id = o.Id };");
    }

    [Fact]
    public void RepositoryCreateAsync_OneCodeStep()
    {
        var flow = Flow(Repos + "OrderRepository", "CreateAsync(Order)");
        var step = Assert.Single(flow.Steps);
        Assert.Equal("code", step.Kind);
        Assert.Empty(step.Context);
    }

    [Fact]
    public void ControllerGet_FrameworkCallFolded()
    {
        var flow = Flow("CleanApi.Api.Controllers.OrdersController", "Get(int)");
        AssertCall(Assert.Single(flow.Steps), Sup + "IOrderSupervisor", "GetAsync(int)", awaited: true,
            [new TargetFact(Sup + "OrderSupervisor", "GetAsync(int)")]);
    }

    [Fact]
    public void Json_SchemaVersion2AndNullConstructorFlow()
    {
        var options = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true };
        Assert.Contains("\"schemaVersion\": 2", JsonSerializer.Serialize(f.Facts, options));
        Assert.Contains("\"constructorFlow\": null", JsonSerializer.Serialize(f.Type(Sup + "OrderSupervisor"), options));
    }
}
