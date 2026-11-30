namespace FolderApi.Features.Orders;

public class Order
{
    public int Id { get; set; }
    public int CustomerId { get; set; }
    public decimal Total { get; set; }
    public bool Cancelled { get; set; }
}
