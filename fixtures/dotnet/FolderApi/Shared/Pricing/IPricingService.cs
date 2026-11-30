namespace FolderApi.Shared.Pricing;

/// <summary>Shared service, not named after an entity.</summary>
public interface IPricingService
{
    decimal PriceWithTax(decimal amount);
}
