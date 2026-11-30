using MediatR;

namespace FolderApi.Features.Customers;

public record DeactivateCustomerCommand(int Id) : IRequest<bool>;
