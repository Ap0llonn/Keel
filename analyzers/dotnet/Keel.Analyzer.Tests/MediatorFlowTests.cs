using Keel.Analyzer;

namespace Keel.Analyzer.Tests;

/// <summary>A MediatR <c>Send</c>/<c>Publish</c> reads as a call to the handler's <c>Handle</c>.</summary>
public class MediatorFlowTests
{
    // Stub MediatR (declared in source here; a NuGet package in real repos) plus app types. Bodies go in App.Svc.
    private const string Prelude = """
        using System.Threading;
        using System.Threading.Tasks;
        namespace MediatR
        {
            public interface IBaseRequest { }
            public interface IRequest<out TResponse> : IBaseRequest { }
            public interface IRequest : IBaseRequest { }
            public interface INotification { }
            public interface IRequestHandler<in TRequest, TResponse> where TRequest : IRequest<TResponse>
            {
                Task<TResponse> Handle(TRequest request, CancellationToken cancellationToken);
            }
            public interface IRequestHandler<in TRequest> where TRequest : IRequest
            {
                Task Handle(TRequest request, CancellationToken cancellationToken);
            }
            public interface INotificationHandler<in TNotification> where TNotification : INotification
            {
                Task Handle(TNotification notification, CancellationToken cancellationToken);
            }
            public interface ISender
            {
                Task<TResponse> Send<TResponse>(IRequest<TResponse> request, CancellationToken cancellationToken = default);
                Task Send<TRequest>(TRequest request, CancellationToken cancellationToken = default) where TRequest : IRequest;
                Task<object?> Send(object request, CancellationToken cancellationToken = default);
            }
            public interface IPublisher
            {
                Task Publish(object notification, CancellationToken cancellationToken = default);
                Task Publish<TNotification>(TNotification notification, CancellationToken cancellationToken = default)
                    where TNotification : INotification;
            }
            public interface IMediator : ISender, IPublisher { }
        }
        namespace App
        {
            using MediatR;
            public class Order { }
            public record GetOrder(int Id) : IRequest<Order>;
            public class GetOrderHandler : IRequestHandler<GetOrder, Order>
            {
                public Task<Order> Handle(GetOrder request, CancellationToken cancellationToken) => Task.FromResult(new Order());
            }
            public record CancelOrder(int Id) : IRequest;
            public class CancelOrderHandler : IRequestHandler<CancelOrder>
            {
                public Task Handle(CancelOrder request, CancellationToken cancellationToken) => Task.CompletedTask;
            }
            public record OrderPlaced(int Id) : INotification;
            public class MailOnPlaced : INotificationHandler<OrderPlaced>
            {
                public Task Handle(OrderPlaced notification, CancellationToken cancellationToken) => Task.CompletedTask;
            }
            public class AuditOnPlaced : INotificationHandler<OrderPlaced>
            {
                public Task Handle(OrderPlaced notification, CancellationToken cancellationToken) => Task.CompletedTask;
            }
            public record Orphan(int Id) : IRequest<bool>;
            public class Repo { public void Save() { } }
        """;

    private static FlowFact Flow(string body)
    {
        var c = new InMemoryCompilation(Prelude + "\n" + $$"""
                public class Svc
                {
                    private readonly IMediator _m = null!;
                    private readonly ISender _s = null!;
                    private readonly Repo _repo = new();
                    public GetOrder Build() => new GetOrder(1);
                    public async Task Run()
                    {
            {{body}}
                    }
                }
            }
            """);
        return c.Flow("App.Svc", "Run")!;
    }

    private static void AssertDispatched(StepFact s, string handler, string signature, params TargetFact[] implementations)
    {
        Assert.Equal("call", s.Kind);
        Assert.Equal(new TargetFact(handler, signature), s.Target);
        Assert.Equal(implementations, s.Implementations);
        Assert.True(s.Dispatched);
        Assert.True(s.Awaited);
        Assert.False(s.NotImplemented);
    }

    private static void AssertSingleCode(FlowFact flow)
    {
        var step = Assert.Single(flow.Steps);
        Assert.Equal("code", step.Kind);
        Assert.Null(step.Target);
        Assert.Null(step.Dispatched);
    }

    [Fact]
    public void Send_WithResponse_TargetsHandlerHandle()
    {
        var flow = Flow("await _m.Send(new GetOrder(1));");
        var step = Assert.Single(flow.Steps);
        AssertDispatched(step, "App.GetOrderHandler", "Handle(GetOrder, CancellationToken)");
    }

    [Fact]
    public void Send_WithoutResponse_TargetsHandlerHandle()
    {
        var flow = Flow("await _m.Send(new CancelOrder(1));");
        var step = Assert.Single(flow.Steps);
        AssertDispatched(step, "App.CancelOrderHandler", "Handle(CancelOrder, CancellationToken)");
    }

    [Fact]
    public void Send_ThroughISender_Works()
    {
        var flow = Flow("await _s.Send(new GetOrder(1));");
        var step = Assert.Single(flow.Steps);
        AssertDispatched(step, "App.GetOrderHandler", "Handle(GetOrder, CancellationToken)");
    }

    [Fact]
    public void Send_VariableTypedAsInterface_UsesStaticType()
    {
        // No handler is keyed on IRequest<Order>: the static type decides, not the runtime one.
        AssertSingleCode(Flow("IRequest<Order> r = new GetOrder(1);\nawait _m.Send(r);"));
    }

    [Fact]
    public void Publish_TwoHandlers_ListsBoth()
    {
        var flow = Flow("await _m.Publish(new OrderPlaced(1));");
        var step = Assert.Single(flow.Steps);
        AssertDispatched(step, "App.AuditOnPlaced", "Handle(OrderPlaced, CancellationToken)",
            new TargetFact("App.AuditOnPlaced", "Handle(OrderPlaced, CancellationToken)"),
            new TargetFact("App.MailOnPlaced", "Handle(OrderPlaced, CancellationToken)"));
    }

    [Fact]
    public void ObjectArgument_StaysCode()
    {
        AssertSingleCode(Flow("object o = new GetOrder(1);\nawait _m.Send(o);"));
    }

    [Fact]
    public void NoHandler_StaysCode()
    {
        AssertSingleCode(Flow("await _m.Send(new Orphan(1));"));
    }

    [Fact]
    public void ArgumentCalls_StillStepsBeforeTheDispatch()
    {
        var flow = Flow("await _m.Send(Build());");
        Assert.Equal(2, flow.Steps.Count);
        Assert.Equal(new TargetFact("App.Svc", "Build()"), flow.Steps[0].Target);
        Assert.Null(flow.Steps[0].Dispatched);
        AssertDispatched(flow.Steps[1], "App.GetOrderHandler", "Handle(GetOrder, CancellationToken)");
    }

    [Fact]
    public void OrdinaryCalls_NotDispatched()
    {
        var flow = Flow("_repo.Save();\nawait _m.Send(new GetOrder(1));");
        Assert.Equal(2, flow.Steps.Count);
        Assert.Equal(new TargetFact("App.Repo", "Save()"), flow.Steps[0].Target);
        Assert.Null(flow.Steps[0].Dispatched);
        AssertDispatched(flow.Steps[1], "App.GetOrderHandler", "Handle(GetOrder, CancellationToken)");
    }
}

/// <summary>The FolderApi fixture references the real MediatR package.</summary>
[Collection("FolderApi")]
public class FolderApiMediatorTests(FolderApiFixture f)
{
    [Fact]
    public void OrdersController_Cancel_DispatchesToCancelOrderHandler()
    {
        var method = f.Type("FolderApi.Features.Orders.OrdersController").Methods.Single(m => m.Signature == "Cancel(int)");
        var step = Assert.Single(method.Flow!.Steps, s => s.Kind == "call");
        Assert.Equal(new TargetFact("FolderApi.Features.Orders.CancelOrderHandler", "Handle(CancelOrderCommand, CancellationToken)"),
            step.Target);
        Assert.Empty(step.Implementations);
        Assert.True(step.Dispatched);
        Assert.True(step.Awaited);
    }
}
