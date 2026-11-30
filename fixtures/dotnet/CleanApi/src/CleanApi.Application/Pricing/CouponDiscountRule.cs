using CleanApi.Domain.Entities;

namespace CleanApi.Application.Pricing;

public class CouponDiscountRule : IDiscountRule
{
    private static readonly Dictionary<string, (decimal Percent, decimal Fixed, decimal MinimumSubtotal)> Coupons = new()
    {
        ["WELCOME10"] = (0.10m, 0m, 0m),
        ["SAVE20"] = (0m, 20m, 100m),
    };

    public bool AppliesTo(Order order, User customer, string? couponCode) =>
        couponCode is not null
        && Coupons.TryGetValue(couponCode.ToUpperInvariant(), out var coupon)
        && order.Subtotal >= coupon.MinimumSubtotal;

    public decimal DiscountFor(Order order, User customer, string? couponCode)
    {
        var coupon = Coupons[couponCode!.ToUpperInvariant()];
        if (coupon.Fixed > 0) return Math.Min(coupon.Fixed, order.Subtotal);
        return Math.Round(order.Subtotal * coupon.Percent, 2);
    }
}
