using CleanApi.Application.Abstractions;
using CleanApi.Application.Dtos;
using CleanApi.Application.Services;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Supervisors;

public class ProductSupervisor : IProductSupervisor
{
    private readonly IProductRepository _repository;
    private readonly IInventoryService _inventory;

    public ProductSupervisor(IProductRepository repository, IInventoryService inventory)
    {
        _repository = repository;
        _inventory = inventory;
    }

    public async Task<ProductDto?> GetAsync(int id)
    {
        var p = await _repository.FindAsync(id);
        return p is null ? null : new ProductDto(p.Id, p.Name);
    }

    public Task<ProductDto> CreateAsync(ProductDto dto)
    {
        throw new NotImplementedException();
    }

    public async Task<ProductDto?> RestockAsync(int id, int quantity)
    {
        if (quantity <= 0) throw new DomainException("Restock quantity must be positive");
        var product = await _inventory.RestockAsync(id, quantity);
        return product is null ? null : new ProductDto(product.Id, product.Name);
    }
}
