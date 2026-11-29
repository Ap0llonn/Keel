namespace CleanApi.Infrastructure.Repositories;

public abstract class Repository<T>
{
    protected List<T> Items { get; } = new();

    public int Count() => Items.Count;
}
