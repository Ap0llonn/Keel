using CleanApi.Application.Abstractions;
using CleanApi.Application.Dtos;
using CleanApi.Application.Services;
using CleanApi.Application.Validation;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Supervisors;

public class OrderSupervisor : IOrderSupervisor
{
    private readonly IOrderRepository _repository;
    private readonly IUserRepository _users;
    private readonly IProductRepository _products;
    private readonly IPricingService _pricing;
    private readonly IInventoryService _inventory;
    private readonly IPaymentService _payments;
    private readonly INotificationService _notifications;
    private readonly OrderValidator _validator;

    public OrderSupervisor(
        IOrderRepository repository,
        IUserRepository users,
        IProductRepository products,
        IPricingService pricing,
        IInventoryService inventory,
        IPaymentService payments,
        INotificationService notifications,
        OrderValidator validator)
    {
        _repository = repository;
        _users = users;
        _products = products;
        _pricing = pricing;
        _inventory = inventory;
        _payments = payments;
        _notifications = notifications;
        _validator = validator;
    }

    public async Task<OrderDto?> GetAsync(int id)
    {
        var o = await _repository.FindAsync(id);
        return o is null ? null : ToDto(o);
    }

    public async Task<IReadOnlyList<OrderDto>> ListAsync()
    {
        var orders = await _repository.ListAsync();
        return orders.Select(ToDto).ToList();
    }

    public async Task<OrderDto> CreateAsync(OrderDto dto)
    {
        var o = await _repository.CreateAsync(new Order { Id = dto.Id });
        return dto with { Id = o.Id };
    }

    /// <summary>Validate, build, price, reserve stock, charge, save, notify.</summary>
    public async Task<OrderReceiptDto> PlaceAsync(PlaceOrderDto request)
    {
        _validator.Validate(request);

        var customer = await _users.FindAsync(request.CustomerId)
            ?? throw new DomainException($"Customer {request.CustomerId} not found");

        var products = await _products.FindManyAsync(request.Items.Select(i => i.ProductId));
        var order = new Order { CustomerId = customer.Id };
        foreach (var item in request.Items)
        {
            var product = products.FirstOrDefault(p => p.Id == item.ProductId)
                ?? throw new DomainException($"Product {item.ProductId} not found");
            if (product.Discontinued)
                throw new DomainException($"{product.Name} is no longer sold");
            order.AddLine(product, item.Quantity);
        }

        var quote = _pricing.Quote(order, customer, request.CouponCode);
        order.ApplyPricing(quote.Discount, quote.Tax, quote.Shipping);

        await _inventory.ReserveAsync(order);
        string paymentReference;
        try
        {
            paymentReference = await _payments.ChargeAsync(customer, order.Total);
        }
        catch (DomainException)
        {
            await _inventory.ReleaseAsync(order);
            throw;
        }

        order.MarkPlaced(paymentReference, DateTime.UtcNow);
        var saved = await _repository.CreateAsync(order);
        await _notifications.OrderPlacedAsync(customer, saved);
        return ToReceipt(saved);
    }

    public async Task<bool> CancelAsync(int id, string reason)
    {
        var order = await _repository.FindAsync(id);
        if (order is null) return false;

        switch (order.Status)
        {
            case OrderStatus.Cancelled:
                return true;
            case OrderStatus.Shipped:
            case OrderStatus.Delivered:
                throw new DomainException("Shipped orders must be returned, not cancelled");
        }

        var wasPlaced = order.Status == OrderStatus.Placed;
        order.Cancel(reason);
        if (wasPlaced)
        {
            await _inventory.ReleaseAsync(order);
            if (order.PaymentReference is { } reference)
                await _payments.RefundAsync(reference, order.Total);
        }

        await _repository.UpdateAsync(order);
        var customer = await _users.FindAsync(order.CustomerId);
        if (customer is not null) await _notifications.OrderCancelledAsync(customer, order, reason);
        return true;
    }

    public async Task<OrderReceiptDto?> ShipAsync(int id)
    {
        var order = await _repository.FindAsync(id);
        if (order is null) return null;

        order.Ship(DateTime.UtcNow);
        await _repository.UpdateAsync(order);

        var customer = await _users.FindAsync(order.CustomerId);
        if (customer is not null) await _notifications.OrderShippedAsync(customer, order);
        return ToReceipt(order);
    }

    // Order has no Name yet (plan models only Id), so the DTO's Name stays empty.
    private static OrderDto ToDto(Order o) => new(o.Id, "");

    private static OrderReceiptDto ToReceipt(Order o) =>
        new(o.Id, o.Status.ToString(), o.Lines.Count, o.Subtotal, o.Discount, o.Tax, o.Shipping, o.Total);
}
