namespace FolderApi.Features.Orders;

public interface IOrderService
{
    Task<OrderDto?> GetAsync(int id);
    Task<IReadOnlyList<OrderDto>> ListAsync();
    Task<OrderDto> CreateAsync(OrderDto dto);
}
