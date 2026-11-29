using CleanApi.Domain.Entities;

namespace CleanApi.Application.Abstractions;

public interface IProductRepository
{
    Task<Product?> FindAsync(int id);
}
