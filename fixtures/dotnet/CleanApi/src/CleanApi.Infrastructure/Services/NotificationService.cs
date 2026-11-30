using System.Text;
using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Infrastructure.Services;

/// <summary>Writes e-mails to the console instead of sending them.</summary>
public class NotificationService : INotificationService
{
    public Task OrderPlacedAsync(User customer, Order order) =>
        SendAsync(customer, $"Order #{order.Id} confirmed", Summarize(order));

    public Task OrderCancelledAsync(User customer, Order order, string reason) =>
        SendAsync(customer, $"Order #{order.Id} cancelled", $"Reason: {reason}\n{Summarize(order)}");

    public Task OrderShippedAsync(User customer, Order order) =>
        SendAsync(customer, $"Order #{order.Id} is on its way", Summarize(order));

    private static string Summarize(Order order)
    {
        var body = new StringBuilder();
        foreach (var line in order.Lines)
        {
            body.AppendLine($"{line.Quantity} x {line.ProductName} @ {line.UnitPrice:C}");
        }

        if (order.Discount > 0) body.AppendLine($"Discount: -{order.Discount:C}");
        body.AppendLine($"Total: {order.Total:C}");
        return body.ToString();
    }

    private static Task SendAsync(User customer, string subject, string body)
    {
        if (string.IsNullOrWhiteSpace(customer.Email))
        {
            Console.WriteLine($"No e-mail for customer {customer.Id}; skipped \"{subject}\"");
            return Task.CompletedTask;
        }

        Console.WriteLine($"To: {customer.Email}\nSubject: {subject}\n\n{body}");
        return Task.CompletedTask;
    }
}
