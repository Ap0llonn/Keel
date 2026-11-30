using FolderApi.Data;

namespace FolderApi.Features.Customers;

public class CustomerRepository : ICustomerRepository
{
    private readonly AppDb _db;

    public CustomerRepository(AppDb db) => _db = db;

    public Task<Customer?> GetAsync(int id) => Task.FromResult(_db.Customers.FirstOrDefault(c => c.Id == id));

    public Task<IReadOnlyList<Customer>> ListAsync() => Task.FromResult<IReadOnlyList<Customer>>(_db.Customers);

    public Task SaveAsync(Customer customer)
    {
        if (!_db.Customers.Contains(customer)) _db.Customers.Add(customer);
        return Task.CompletedTask;
    }
}
