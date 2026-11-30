namespace CleanApi.Application.Dtos;

public record PlaceOrderDto(int CustomerId, IReadOnlyList<OrderItemDto> Items, string? CouponCode);
