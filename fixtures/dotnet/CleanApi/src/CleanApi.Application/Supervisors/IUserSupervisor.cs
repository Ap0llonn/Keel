using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public interface IUserSupervisor
{
    Task<UserDto?> GetAsync(int id);
    Task<UserDto> CreateAsync(UserDto dto);
}
