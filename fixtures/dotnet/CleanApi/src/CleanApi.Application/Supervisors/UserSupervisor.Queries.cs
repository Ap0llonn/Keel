using CleanApi.Application.Dtos;

namespace CleanApi.Application.Supervisors;

public partial class UserSupervisor
{
    public async Task<UserDto?> GetAsync(int id)
    {
        var user = await _repository.FindAsync(id);
        return user is null ? null : new UserDto(user.Id, user.Name);
    }
}
