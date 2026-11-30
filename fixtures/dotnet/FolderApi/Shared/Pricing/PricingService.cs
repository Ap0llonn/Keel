namespace FolderApi.Shared.Pricing;

public class PricingService : IPricingService
{
    private readonly TaxCalculator _tax;

    public PricingService(TaxCalculator tax) => _tax = tax;

    public decimal PriceWithTax(decimal amount) => amount + _tax.TaxFor(amount);
}
