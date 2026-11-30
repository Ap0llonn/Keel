namespace FolderApi.Features.Customers;

public class CustomerPolicy
{
    public bool CanDeactivate(Customer customer) => customer.Active;
}
