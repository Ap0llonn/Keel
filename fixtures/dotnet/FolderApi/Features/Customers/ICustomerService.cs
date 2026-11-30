namespace FolderApi.Features.Customers;

public interface ICustomerService
{
    Task<CustomerDto?> GetAsync(int id);
    Task<IReadOnlyList<CustomerDto>> ListAsync();
}
