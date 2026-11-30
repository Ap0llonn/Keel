namespace CleanApi.Domain.Entities;

public class User
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public CustomerTier Tier { get; set; } = CustomerTier.Standard;

    public bool IsDelete()
    {
        throw new NotImplementedException();
    }
}
