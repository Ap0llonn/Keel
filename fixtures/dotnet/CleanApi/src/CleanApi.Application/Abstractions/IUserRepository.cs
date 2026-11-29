using CleanApi.Domain.Entities;

namespace CleanApi.Application.Abstractions;

public interface IUserRepository
{
    Task<User?> FindAsync(int id);
}
