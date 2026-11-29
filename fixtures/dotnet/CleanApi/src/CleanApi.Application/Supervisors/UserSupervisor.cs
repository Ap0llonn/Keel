using CleanApi.Application.Abstractions;
using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public partial class UserSupervisor : IUserSupervisor
{
    private readonly IUserRepository _repository;

    public UserSupervisor(IUserRepository repository) => _repository = repository;

    public async Task<UserDto> CreateAsync(UserDto dto)
    {
        await Task.Yield();
        return dto;
    }
}
