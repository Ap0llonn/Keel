using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Infrastructure.Repositories;

public class ProductRepository : Repository<Product>, IProductRepository
{
    public Task<Product?> FindAsync(int id) => Task.FromResult(Items.FirstOrDefault(x => x.Id == id));
}
