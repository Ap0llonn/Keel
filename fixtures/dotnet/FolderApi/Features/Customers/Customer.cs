namespace FolderApi.Features.Customers;

public class Customer
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public bool Active { get; set; } = true;
}
