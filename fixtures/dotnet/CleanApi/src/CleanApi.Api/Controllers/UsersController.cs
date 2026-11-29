using CleanApi.Application.Dtos;
using CleanApi.Application.Supervisors;
using Microsoft.AspNetCore.Mvc;

namespace CleanApi.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class UsersController : ControllerBase
{
    private readonly IUserSupervisor _supervisor;

    public UsersController(IUserSupervisor supervisor) => _supervisor = supervisor;

    [HttpGet]
    public async Task<IActionResult> Get(int id) => Ok(await _supervisor.GetAsync(id));

    [HttpPost]
    public async Task<IActionResult> Create(UserDto dto) => Ok(await _supervisor.CreateAsync(dto));
}
