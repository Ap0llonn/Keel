namespace FolderApi.Features.Orders;

public interface IOrderRepository
{
    Task<Order?> GetAsync(int id);
    Task<IReadOnlyList<Order>> ListAsync();
    Task SaveAsync(Order order);
}
