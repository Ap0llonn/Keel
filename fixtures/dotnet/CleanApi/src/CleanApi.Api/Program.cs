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

var app = builder.Build();

app.MapControllers();
app.MapGet("/health", () => "ok");

app.Run();
