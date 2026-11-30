using CleanApi.Domain.Entities;

namespace CleanApi.Application.Abstractions;

/// <summary>Customer e-mails; implemented in Infrastructure.</summary>
public interface INotificationService
{
    Task OrderPlacedAsync(User customer, Order order);
    Task OrderCancelledAsync(User customer, Order order, string reason);
    Task OrderShippedAsync(User customer, Order order);
}
