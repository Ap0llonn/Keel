using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public interface IOrderSupervisor
{
    Task<OrderDto?> GetAsync(int id);
    Task<IReadOnlyList<OrderDto>> ListAsync();
    Task<OrderDto> CreateAsync(OrderDto dto);
}
