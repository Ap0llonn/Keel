using CleanApi.Application.Pricing;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Services;

public class PricingService : IPricingService
{
    private const decimal MaxDiscountShare = 0.30m;
    private const decimal FreeShippingThreshold = 150m;

    private readonly IEnumerable<IDiscountRule> _rules;
    private readonly TaxCalculator _tax;

    public PricingService(IEnumerable<IDiscountRule> rules, TaxCalculator tax)
    {
        _rules = rules;
        _tax = tax;
    }

    public PriceQuote Quote(Order order, User customer, string? couponCode)
    {
        if (order.Lines.Count == 0) throw new DomainException("Cannot price an empty order");

        var subtotal = order.Subtotal;
        var discount = 0m;
        foreach (var rule in _rules)
        {
            if (!rule.AppliesTo(order, customer, couponCode)) continue;
            discount += rule.DiscountFor(order, customer, couponCode);
        }

        discount = CapDiscount(subtotal, discount);
        var taxable = subtotal - discount;
        var tax = _tax.TaxFor(taxable);
        var shipping = ShippingFor(order, taxable);
        return new PriceQuote(subtotal, discount, tax, shipping);
    }

    private static decimal CapDiscount(decimal subtotal, decimal discount) =>
        Math.Min(discount, Math.Round(subtotal * MaxDiscountShare, 2));

    private static decimal ShippingFor(Order order, decimal discountedSubtotal)
    {
        if (discountedSubtotal >= FreeShippingThreshold) return 0m;
        var items = order.Lines.Sum(l => l.Quantity);
        return items switch
        {
            <= 2 => 5m,
            <= 10 => 12m,
            _ => 25m,
        };
    }
}
