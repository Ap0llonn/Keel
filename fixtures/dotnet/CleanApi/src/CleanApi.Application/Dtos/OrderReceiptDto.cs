namespace CleanApi.Application.Dtos;

public record OrderReceiptDto(
    int OrderId,
    string Status,
    int LineCount,
    decimal Subtotal,
    decimal Discount,
    decimal Tax,
    decimal Shipping,
    decimal Total);
