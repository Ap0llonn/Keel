using CleanApi.Application.Dtos;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Validation;

public class OrderValidator
{
    private const int MaxLines = 25;
    private const int MaxQuantityPerLine = 100;

    public void Validate(PlaceOrderDto request)
    {
        var errors = new List<string>();
        if (request.CustomerId <= 0) errors.Add("A customer is required");
        if (request.Items.Count == 0) errors.Add("An order needs at least one item");
        if (request.Items.Count > MaxLines) errors.Add($"An order holds at most {MaxLines} items");

        foreach (var item in request.Items)
        {
            if (item.Quantity <= 0 || item.Quantity > MaxQuantityPerLine)
                errors.Add($"Quantity for product {item.ProductId} must be between 1 and {MaxQuantityPerLine}");
        }

        var duplicates = request.Items.GroupBy(i => i.ProductId).Where(g => g.Count() > 1).Select(g => g.Key).ToList();
        if (duplicates.Count > 0) errors.Add($"Products listed twice: {string.Join(", ", duplicates)}");

        if (request.CouponCode is not null && !IsWellFormedCoupon(request.CouponCode))
            errors.Add("Coupon codes are 4 to 12 letters or digits");

        if (errors.Count > 0) throw new DomainException(string.Join("; ", errors));
    }

    private static bool IsWellFormedCoupon(string code) =>
        code.Length is >= 4 and <= 12 && code.All(char.IsLetterOrDigit);
}
