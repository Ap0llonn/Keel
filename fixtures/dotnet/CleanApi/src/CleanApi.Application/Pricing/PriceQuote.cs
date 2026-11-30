namespace CleanApi.Application.Pricing;

public record PriceQuote(decimal Subtotal, decimal Discount, decimal Tax, decimal Shipping)
{
    public decimal Total => Subtotal - Discount + Tax + Shipping;
}
