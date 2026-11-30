using FolderApi.Data;

namespace FolderApi.Features.Orders;

public class OrderRepository : IOrderRepository
{
    private readonly AppDb _db;

    public OrderRepository(AppDb db) => _db = db;

    public Task<Order?> GetAsync(int id) => Task.FromResult(_db.Orders.FirstOrDefault(o => o.Id == id));

    public Task<IReadOnlyList<Order>> ListAsync() => Task.FromResult<IReadOnlyList<Order>>(_db.Orders);

    public Task SaveAsync(Order order)
    {
        if (!_db.Orders.Contains(order)) _db.Orders.Add(order);
        return Task.CompletedTask;
    }
}
