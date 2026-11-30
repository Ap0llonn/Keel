using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public interface IProductSupervisor
{
    Task<ProductDto?> GetAsync(int id);
    Task<ProductDto> CreateAsync(ProductDto dto);
    Task<ProductDto?> RestockAsync(int id, int quantity);
}
