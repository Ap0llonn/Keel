namespace FolderApi.Features.Orders;

/// <summary>Business rule class: decides whether an order may be cancelled.</summary>
public class OrderPolicy
{
    public bool CanCancel(Order order) => !order.Cancelled && order.Total < 1000m;
}
