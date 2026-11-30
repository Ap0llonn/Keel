using CleanApi.Application.Pricing;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Services;

public interface IPricingService
{
    PriceQuote Quote(Order order, User customer, string? couponCode);
}
