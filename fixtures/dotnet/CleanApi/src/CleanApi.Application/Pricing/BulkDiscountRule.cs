using CleanApi.Domain.Entities;

namespace CleanApi.Application.Pricing;

public class BulkDiscountRule : IDiscountRule
{
    private const int BulkQuantity = 10;
    private const int WholesaleQuantity = 50;

    public bool AppliesTo(Order order, User customer, string? couponCode) => TotalQuantity(order) >= BulkQuantity;

    public decimal DiscountFor(Order order, User customer, string? couponCode)
    {
        var quantity = TotalQuantity(order);
        var rate = quantity >= WholesaleQuantity ? 0.10m : 0.05m;
        return Math.Round(order.Subtotal * rate, 2);
    }

    private static int TotalQuantity(Order order) => order.Lines.Sum(l => l.Quantity);
}
