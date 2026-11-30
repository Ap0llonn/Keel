using FolderApi.Features.Customers;
using FolderApi.Features.Orders;

namespace FolderApi.Data;

/// <summary>In-memory store standing in for a DbContext.</summary>
public class AppDb
{
    public List<Order> Orders { get; } = new();
    public List<Customer> Customers { get; } = new();
}
