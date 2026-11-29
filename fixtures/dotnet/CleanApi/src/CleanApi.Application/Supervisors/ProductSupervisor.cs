using CleanApi.Application.Abstractions;
using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public class ProductSupervisor : IProductSupervisor
{
    private readonly IProductRepository _repository;

    public ProductSupervisor(IProductRepository repository) => _repository = repository;

    public async Task<ProductDto?> GetAsync(int id)
    {
        var p = await _repository.FindAsync(id);
        return p is null ? null : new ProductDto(p.Id, p.Name);
    }

    public Task<ProductDto> CreateAsync(ProductDto dto)
    {
        throw new NotImplementedException();
    }
}
