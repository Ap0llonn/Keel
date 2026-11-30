using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Infrastructure.Repositories;

public class ProductRepository : Repository<Product>, IProductRepository
{
    public Task<Product?> FindAsync(int id) => Task.FromResult(Items.FirstOrDefault(x => x.Id == id));

    public Task<IReadOnlyList<Product>> FindManyAsync(IEnumerable<int> ids)
    {
        var wanted = ids.ToHashSet();
        return Task.FromResult<IReadOnlyList<Product>>(Items.Where(x => wanted.Contains(x.Id)).ToList());
    }

    public Task UpdateAsync(Product product)
    {
        Replace(x => x.Id == product.Id, product, $"Product {product.Id}");
        return Task.CompletedTask;
    }
}
