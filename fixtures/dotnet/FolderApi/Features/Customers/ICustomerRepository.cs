namespace FolderApi.Features.Customers;

public interface ICustomerRepository
{
    Task<Customer?> GetAsync(int id);
    Task<IReadOnlyList<Customer>> ListAsync();
    Task SaveAsync(Customer customer);
}
