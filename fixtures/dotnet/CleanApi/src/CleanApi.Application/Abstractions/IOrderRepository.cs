using CleanApi.Domain.Entities;

namespace CleanApi.Application.Abstractions;

public interface IOrderRepository
{
    Task<Order?> FindAsync(int id);
    Task<IReadOnlyList<Order>> ListAsync();
    Task<Order> CreateAsync(Order entity);
    Task UpdateAsync(Order entity);
}
