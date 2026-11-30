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
}
