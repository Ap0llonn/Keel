using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace FolderApi.Features.Orders;

[ApiController]
[Route("api/orders")]
public class OrdersController : ControllerBase
{
    private readonly IOrderService _orders;
    private readonly IMediator _mediator;

    public OrdersController(IOrderService orders, IMediator mediator)
    {
        _orders = orders;
        _mediator = mediator;
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<OrderDto>> Get(int id) =>
        await _orders.GetAsync(id) is { } dto ? dto : NotFound();

    [HttpGet]
    public Task<IReadOnlyList<OrderDto>> List() => _orders.ListAsync();

    [HttpPost]
    public Task<OrderDto> Create(OrderDto dto) => _orders.CreateAsync(dto);

    [HttpPost("{id}/cancel")]
    [Authorize(Policy = "CanCancelOrder")]
    public async Task<IActionResult> Cancel(int id) =>
        await _mediator.Send(new CancelOrderCommand(id)) ? NoContent() : Conflict();
}
