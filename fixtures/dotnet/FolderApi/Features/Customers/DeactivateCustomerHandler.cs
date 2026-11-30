using MediatR;

namespace FolderApi.Features.Customers;

public class DeactivateCustomerHandler : IRequestHandler<DeactivateCustomerCommand, bool>
{
    private readonly ICustomerRepository _customers;
    private readonly CustomerPolicy _policy;

    public DeactivateCustomerHandler(ICustomerRepository customers, CustomerPolicy policy)
    {
        _customers = customers;
        _policy = policy;
    }

    public async Task<bool> Handle(DeactivateCustomerCommand request, CancellationToken cancellationToken)
    {
        var customer = await _customers.GetAsync(request.Id);
        if (customer is null || !_policy.CanDeactivate(customer)) return false;
        customer.Active = false;
        await _customers.SaveAsync(customer);
        return true;
    }
}
