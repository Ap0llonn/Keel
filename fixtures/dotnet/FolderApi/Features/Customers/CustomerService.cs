namespace FolderApi.Features.Customers;

public class CustomerService : ICustomerService
{
    private readonly ICustomerRepository _customers;

    public CustomerService(ICustomerRepository customers) => _customers = customers;

    public async Task<CustomerDto?> GetAsync(int id)
    {
        var c = await _customers.GetAsync(id);
        return c is null ? null : new CustomerDto(c.Id, c.Name);
    }

    public async Task<IReadOnlyList<CustomerDto>> ListAsync() =>
        (await _customers.ListAsync()).Select(c => new CustomerDto(c.Id, c.Name)).ToList();
}
