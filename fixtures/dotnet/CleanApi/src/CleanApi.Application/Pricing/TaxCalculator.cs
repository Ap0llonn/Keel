namespace CleanApi.Application.Pricing;

/// <summary>The only "Calculator": a one-of-a-kind class.</summary>
public class TaxCalculator
{
    private const decimal Rate = 0.15m;

    public decimal TaxFor(decimal taxableAmount)
    {
        if (taxableAmount <= 0) return 0m;
        return Math.Round(taxableAmount * Rate, 2, MidpointRounding.AwayFromZero);
    }
}
