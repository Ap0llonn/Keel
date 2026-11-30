using CleanApi.Application.Abstractions;
using CleanApi.Application.Supervisors;
using CleanApi.Infrastructure.Repositories;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddScoped<IUserSupervisor, UserSupervisor>();
builder.Services.AddScoped<IProductSupervisor, ProductSupervisor>();
builder.Services.AddScoped<IOrderSupervisor, OrderSupervisor>();
builder.Services.AddScoped<IUserRepository, UserRepository>();
builder.Services.AddScoped<IProductRepository, ProductRepository>();
builder.Services.AddScoped<IOrderRepository, OrderRepository>();

// Business services (fully qualified so the registrations above keep their line numbers).
builder.Services.AddScoped<CleanApi.Application.Services.IPricingService, CleanApi.Application.Services.PricingService>();
builder.Services.AddScoped<CleanApi.Application.Services.IInventoryService, CleanApi.Application.Services.InventoryService>();
builder.Services.AddScoped<IPaymentService, CleanApi.Infrastructure.Services.PaymentService>();
builder.Services.AddScoped<INotificationService, CleanApi.Infrastructure.Services.NotificationService>();
builder.Services.AddScoped<CleanApi.Application.Validation.OrderValidator>();
builder.Services.AddScoped<CleanApi.Application.Pricing.TaxCalculator>();
builder.Services.AddScoped<CleanApi.Application.Pricing.IDiscountRule, CleanApi.Application.Pricing.LoyaltyDiscountRule>();
builder.Services.AddScoped<CleanApi.Application.Pricing.IDiscountRule, CleanApi.Application.Pricing.BulkDiscountRule>();
builder.Services.AddScoped<CleanApi.Application.Pricing.IDiscountRule, CleanApi.Application.Pricing.CouponDiscountRule>();

var app = builder.Build();

app.MapControllers();
app.MapGet("/health", () => "ok");

app.Run();
