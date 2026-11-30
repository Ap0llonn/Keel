namespace CleanApi.Domain.Entities;

public class Order
{
    public int Id { get; set; }
    public int CustomerId { get; set; }
    public OrderStatus Status { get; private set; } = OrderStatus.Draft;
    public List<OrderLine> Lines { get; } = new();
    public decimal Subtotal => Lines.Sum(l => l.LineTotal);
    public decimal Discount { get; private set; }
    public decimal Tax { get; private set; }
    public decimal Shipping { get; private set; }
    public decimal Total => Subtotal - Discount + Tax + Shipping;
    public string? PaymentReference { get; private set; }
    public string? CancellationReason { get; private set; }
    public DateTime? PlacedAt { get; private set; }
    public DateTime? ShippedAt { get; private set; }

    public void AddLine(Product product, int quantity)
    {
        EnsureStatus(OrderStatus.Draft, "add lines to");
        if (quantity <= 0) throw new DomainException("Quantity must be positive");

        var existing = Lines.FirstOrDefault(l => l.ProductId == product.Id);
        if (existing is not null)
        {
            existing.Quantity += quantity;
            return;
        }

        Lines.Add(new OrderLine
        {
            ProductId = product.Id,
            ProductName = product.Name,
            UnitPrice = product.Price,
            Quantity = quantity,
        });
    }

    public void ApplyPricing(decimal discount, decimal tax, decimal shipping)
    {
        EnsureStatus(OrderStatus.Draft, "price");
        if (discount < 0 || discount > Subtotal) throw new DomainException("Discount must be between 0 and the subtotal");
        Discount = discount;
        Tax = tax;
        Shipping = shipping;
    }

    public void MarkPlaced(string paymentReference, DateTime at)
    {
        EnsureStatus(OrderStatus.Draft, "place");
        PaymentReference = paymentReference;
        PlacedAt = at;
        Status = OrderStatus.Placed;
    }

    public void Cancel(string reason)
    {
        if (Status is OrderStatus.Shipped or OrderStatus.Delivered)
            throw new DomainException($"Order {Id} has already shipped");
        CancellationReason = reason;
        Status = OrderStatus.Cancelled;
    }

    public void Ship(DateTime at)
    {
        EnsureStatus(OrderStatus.Placed, "ship");
        ShippedAt = at;
        Status = OrderStatus.Shipped;
    }

    private void EnsureStatus(OrderStatus expected, string action)
    {
        if (Status != expected) throw new DomainException($"Cannot {action} an order that is {Status}");
    }
}
