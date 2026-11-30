using CleanApi.Application.Abstractions;
using CleanApi.Domain.Entities;

namespace CleanApi.Application.Services;

public class InventoryService : IInventoryService
{
    private readonly IProductRepository _products;

    public InventoryService(IProductRepository products) => _products = products;

    public async Task ReserveAsync(Order order)
    {
        var products = await _products.FindManyAsync(order.Lines.Select(l => l.ProductId));
        foreach (var line in order.Lines)
        {
            var product = products.FirstOrDefault(p => p.Id == line.ProductId)
                ?? throw new DomainException($"Product {line.ProductId} not found");
            if (product.Stock < line.Quantity)
                throw new DomainException($"Only {product.Stock} of {product.Name} left");
            product.Stock -= line.Quantity;
        }

        foreach (var product in products)
        {
            await _products.UpdateAsync(product);
        }
    }

    public async Task ReleaseAsync(Order order)
    {
        foreach (var line in order.Lines)
        {
            var product = await _products.FindAsync(line.ProductId);
            if (product is null) continue;
            product.Stock += line.Quantity;
            await _products.UpdateAsync(product);
        }
    }

    public async Task<Product?> RestockAsync(int productId, int quantity)
    {
        var product = await _products.FindAsync(productId);
        if (product is null) return null;
        if (product.Discontinued) throw new DomainException($"{product.Name} is discontinued");

        product.Stock += quantity;
        await _products.UpdateAsync(product);
        return product;
    }
}
