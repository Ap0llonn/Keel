using MediatR;

namespace FolderApi.Features.Orders;

public record CancelOrderCommand(int Id) : IRequest<bool>;
