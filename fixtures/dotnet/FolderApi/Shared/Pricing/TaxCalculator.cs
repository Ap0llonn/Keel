namespace FolderApi.Shared.Pricing;

/// <summary>The only "Calculator": a one-of-a-kind class.</summary>
public class TaxCalculator
{
    public decimal TaxFor(decimal amount) => Math.Round(amount * 0.15m, 2);
}
