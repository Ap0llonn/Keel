using CleanApi.Application.Abstractions;
using CleanApi.Application.Dtos;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Supervisors;

public class OrderSupervisor : IOrderSupervisor
{
    private readonly IOrderRepository _repository;

    public OrderSupervisor(IOrderRepository repository) => _repository = repository;

    public async Task<OrderDto?> GetAsync(int id)
    {
        var o = await _repository.FindAsync(id);
        return o is null ? null : ToDto(o);
    }

    public async Task<IReadOnlyList<OrderDto>> ListAsync()
    {
        var orders = await _repository.ListAsync();
        return orders.Select(ToDto).ToList();
    }

    public async Task<OrderDto> CreateAsync(OrderDto dto)
    {
        var o = await _repository.CreateAsync(new Order { Id = dto.Id });
        return dto with { Id = o.Id };
    }

    // Order has no Name yet (plan models only Id), so the DTO's Name stays empty.
    private static OrderDto ToDto(Order o) => new(o.Id, "");
}
