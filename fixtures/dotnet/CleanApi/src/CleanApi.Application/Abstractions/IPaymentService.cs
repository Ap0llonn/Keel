using CleanApi.Domain.Entities;

namespace CleanApi.Application.Abstractions;

/// <summary>Outbound payment provider; implemented in Infrastructure.</summary>
public interface IPaymentService
{
    Task<string> ChargeAsync(User customer, decimal amount);
    Task RefundAsync(string paymentReference, decimal amount);
}
