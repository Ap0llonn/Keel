using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public interface IOrderSupervisor
{
    Task<OrderDto?> GetAsync(int id);
    Task<IReadOnlyList<OrderDto>> ListAsync();
    Task<OrderDto> CreateAsync(OrderDto dto);
    Task<OrderReceiptDto> PlaceAsync(PlaceOrderDto request);
    Task<bool> CancelAsync(int id, string reason);
    Task<OrderReceiptDto?> ShipAsync(int id);
}
