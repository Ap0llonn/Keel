using MediatR;

namespace FolderApi.Features.Orders;

/// <summary>Reached only through IMediator.Send: no type references it directly.</summary>
public class CancelOrderHandler : IRequestHandler<CancelOrderCommand, bool>
{
    private readonly IOrderRepository _orders;
    private readonly OrderPolicy _policy;

    public CancelOrderHandler(IOrderRepository orders, OrderPolicy policy)
    {
        _orders = orders;
        _policy = policy;
    }

    public async Task<bool> Handle(CancelOrderCommand request, CancellationToken cancellationToken)
    {
        var order = await _orders.GetAsync(request.Id);
        if (order is null || !_policy.CanCancel(order)) return false;
        order.Cancelled = true;
        await _orders.SaveAsync(order);
        return true;
    }
}
