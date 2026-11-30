using CleanApi.Application.Dtos;
using CleanApi.Application.Supervisors;
using Microsoft.AspNetCore.Mvc;

namespace CleanApi.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class ProductsController : ControllerBase
{
    private readonly IProductSupervisor _supervisor;

    public ProductsController(IProductSupervisor supervisor) => _supervisor = supervisor;

    [HttpGet]
    public async Task<IActionResult> Get(int id) => Ok(await _supervisor.GetAsync(id));

    [HttpPost]
    public async Task<IActionResult> Create(ProductDto dto) => Ok(await _supervisor.CreateAsync(dto));

    [HttpPost("{id}/restock")]
    public async Task<IActionResult> Restock(int id, int quantity) =>
        await _supervisor.RestockAsync(id, quantity) is { } product ? Ok(product) : NotFound();
}
