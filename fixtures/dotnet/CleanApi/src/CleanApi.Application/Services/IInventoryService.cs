using CleanApi.Domain.Entities;

namespace CleanApi.Application.Services;

public interface IInventoryService
{
    Task ReserveAsync(Order order);
    Task ReleaseAsync(Order order);
    Task<Product?> RestockAsync(int productId, int quantity);
}
