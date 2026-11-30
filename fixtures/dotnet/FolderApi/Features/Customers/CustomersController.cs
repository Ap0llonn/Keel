using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace FolderApi.Features.Customers;

[ApiController]
[Route("api/customers")]
public class CustomersController : ControllerBase
{
    private readonly ICustomerService _customers;
    private readonly IMediator _mediator;

    public CustomersController(ICustomerService customers, IMediator mediator)
    {
        _customers = customers;
        _mediator = mediator;
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<CustomerDto>> Get(int id) =>
        await _customers.GetAsync(id) is { } dto ? dto : NotFound();

    [HttpGet]
    public Task<IReadOnlyList<CustomerDto>> List() => _customers.ListAsync();

    [HttpPost("{id}/deactivate")]
    public async Task<IActionResult> Deactivate(int id) =>
        await _mediator.Send(new DeactivateCustomerCommand(id)) ? NoContent() : Conflict();
}
