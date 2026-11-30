using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Infrastructure.Repositories;

public class OrderRepository : Repository<Order>, IOrderRepository
{
    public Task<Order?> FindAsync(int id) => Task.FromResult(Items.FirstOrDefault(x => x.Id == id));

    public Task<IReadOnlyList<Order>> ListAsync() => Task.FromResult<IReadOnlyList<Order>>(Items.ToList());

    public Task<Order> CreateAsync(Order entity)
    {
        Items.Add(entity);
        return Task.FromResult(entity);
    }

    public Task UpdateAsync(Order entity)
    {
        Replace(x => x.Id == entity.Id, entity, $"Order {entity.Id}");
        return Task.CompletedTask;
    }
}
