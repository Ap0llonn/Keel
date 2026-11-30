namespace CleanApi.Infrastructure.Repositories;

public abstract class Repository<T>
{
    protected List<T> Items { get; } = new();

    public int Count() => Items.Count;

    protected void Replace(Predicate<T> match, T entity, string description)
    {
        var index = Items.FindIndex(match);
        if (index < 0) throw new KeyNotFoundException($"{description} does not exist");
        Items[index] = entity;
    }
}
