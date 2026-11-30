using CleanApi.Application.Dtos;
using CleanApi.Application.Supervisors;
using Microsoft.AspNetCore.Mvc;

namespace CleanApi.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class OrdersController : ControllerBase
{
    private readonly IOrderSupervisor _supervisor;

    public OrdersController(IOrderSupervisor supervisor) => _supervisor = supervisor;

    [HttpGet]
    public async Task<IActionResult> Get(int id) => Ok(await _supervisor.GetAsync(id));

    [HttpGet("list")]
    public async Task<IActionResult> List() => Ok(await _supervisor.ListAsync());

    [HttpPost]
    public async Task<IActionResult> Create(OrderDto dto) => Ok(await _supervisor.CreateAsync(dto));

    [HttpPost("place")]
    public async Task<IActionResult> Place(PlaceOrderDto request) => Ok(await _supervisor.PlaceAsync(request));

    [HttpPost("{id}/cancel")]
    public async Task<IActionResult> Cancel(int id, string reason) =>
        await _supervisor.CancelAsync(id, reason) ? NoContent() : NotFound();

    [HttpPost("{id}/ship")]
    public async Task<IActionResult> Ship(int id) =>
        await _supervisor.ShipAsync(id) is { } receipt ? Ok(receipt) : NotFound();
}
