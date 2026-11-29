using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Infrastructure.Repositories;

public class UserRepository : Repository<User>, IUserRepository
{
    public Task<User?> FindAsync(int id) => Task.FromResult(Items.FirstOrDefault(x => x.Id == id));
}
