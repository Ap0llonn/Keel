using CleanApi.Domain.Entities;

namespace CleanApi.Application.Pricing;

public class LoyaltyDiscountRule : IDiscountRule
{
    public bool AppliesTo(Order order, User customer, string? couponCode) => customer.Tier != CustomerTier.Standard;

    public decimal DiscountFor(Order order, User customer, string? couponCode) =>
        Math.Round(order.Subtotal * RateFor(customer.Tier), 2);

    private static decimal RateFor(CustomerTier tier) => tier switch
    {
        CustomerTier.Silver => 0.03m,
        CustomerTier.Gold => 0.07m,
        _ => 0m,
    };
}
