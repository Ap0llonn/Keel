using CleanApi.Application.Dtos;

namespace CleanApi.Application.Queries;

public interface IQuery<TResult> { }

// CQRS style: the only link to UserDto is the base list's type argument.
public record GetUserQuery(int Id) : IQuery<UserDto>;
