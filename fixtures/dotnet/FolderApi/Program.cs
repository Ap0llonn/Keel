using FolderApi.Data;
using FolderApi.Features.Customers;
using FolderApi.Features.Orders;
using FolderApi.Shared.Pricing;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<Program>());
builder.Services.AddAuthorization(options =>
{
    // String policies: not types, so the analyzer has nothing to see.
    options.AddPolicy("CanCancelOrder", p => p.RequireClaim("role", "support"));
});

builder.Services.AddSingleton<AppDb>();
builder.Services.AddScoped<IOrderService, OrderService>();
builder.Services.AddScoped<ICustomerService, CustomerService>();
builder.Services.AddScoped<IOrderRepository, OrderRepository>();
builder.Services.AddScoped<ICustomerRepository, CustomerRepository>();
builder.Services.AddScoped<IPricingService, PricingService>();
builder.Services.AddScoped<OrderPolicy>();
builder.Services.AddScoped<CustomerPolicy>();
builder.Services.AddScoped<TaxCalculator>();

var app = builder.Build();

app.MapControllers();

app.Run();
