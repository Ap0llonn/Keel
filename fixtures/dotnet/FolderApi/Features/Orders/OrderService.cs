using FolderApi.Shared.Pricing;

namespace FolderApi.Features.Orders;

public class OrderService : IOrderService
{
    private readonly IOrderRepository _orders;
    private readonly IPricingService _pricing;

    public OrderService(IOrderRepository orders, IPricingService pricing)
    {
        _orders = orders;
        _pricing = pricing;
    }

    public async Task<OrderDto?> GetAsync(int id)
    {
        var order = await _orders.GetAsync(id);
        return order is null ? null : new OrderDto(order.Id, order.CustomerId, order.Total);
    }

    public async Task<IReadOnlyList<OrderDto>> ListAsync() =>
        (await _orders.ListAsync()).Select(o => new OrderDto(o.Id, o.CustomerId, o.Total)).ToList();

    public async Task<OrderDto> CreateAsync(OrderDto dto)
    {
        var order = new Order { Id = dto.Id, CustomerId = dto.CustomerId, Total = _pricing.PriceWithTax(dto.Total) };
        await _orders.SaveAsync(order);
        return new OrderDto(order.Id, order.CustomerId, order.Total);
    }
}
