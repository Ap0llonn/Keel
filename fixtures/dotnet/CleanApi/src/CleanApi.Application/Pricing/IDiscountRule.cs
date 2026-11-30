using CleanApi.Domain.Entities;

namespace CleanApi.Application.Pricing;

/// <summary>One way of lowering an order's price. Several implementations: a call through it is not a single target.</summary>
public interface IDiscountRule
{
    bool AppliesTo(Order order, User customer, string? couponCode);
    decimal DiscountFor(Order order, User customer, string? couponCode);
}
