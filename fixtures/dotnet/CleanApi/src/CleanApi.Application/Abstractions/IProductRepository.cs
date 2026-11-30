using CleanApi.Domain.Entities;

namespace CleanApi.Application.Abstractions;

public interface IProductRepository
{
    Task<Product?> FindAsync(int id);
    Task<IReadOnlyList<Product>> FindManyAsync(IEnumerable<int> ids);
    Task UpdateAsync(Product product);
}
