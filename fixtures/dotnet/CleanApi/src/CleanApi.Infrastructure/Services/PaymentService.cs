using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Infrastructure.Services;

/// <summary>Stands in for a card processor: keeps charges in memory.</summary>
public class PaymentService : IPaymentService
{
    private const decimal ManualReviewThreshold = 5000m;

    private readonly Dictionary<string, decimal> _charges = new();

    public Task<string> ChargeAsync(User customer, decimal amount)
    {
        if (amount <= 0) throw new DomainException("Charge amount must be positive");
        if (amount > ManualReviewThreshold && customer.Tier == CustomerTier.Standard)
            throw new DomainException("Payment declined: amount needs manual review");

        var reference = $"PAY-{Guid.NewGuid():N}";
        _charges[reference] = amount;
        return Task.FromResult(reference);
    }

    public Task RefundAsync(string paymentReference, decimal amount)
    {
        if (!_charges.TryGetValue(paymentReference, out var charged))
            throw new DomainException($"Unknown payment {paymentReference}");
        if (amount > charged)
            throw new DomainException($"Cannot refund {amount}; only {charged} was charged");

        _charges[paymentReference] = charged - amount;
        return Task.CompletedTask;
    }
}
