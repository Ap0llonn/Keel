namespace SlicePlanner.Analyzer.Tests;

[Collection("CleanApi")]
public class RegistrationAndEndpointTests(CleanApiFixture f)
{
    [Fact]
    public void Registrations_Found()
    {
        Assert.Equal(4, f.Facts.Registrations.Count);
        var r = Assert.Single(f.Facts.Registrations, x => x.Implementation == "CleanApi.Application.Supervisors.UserSupervisor");
        Assert.Equal("CleanApi.Application.Supervisors.IUserSupervisor", r.Service);
        Assert.Equal("Scoped", r.Lifetime);
        Assert.Equal("src/CleanApi.Api/Program.cs", r.File);
        Assert.Equal(8, r.Line);
    }

    [Fact]
    public void ControllerEndpoints()
    {
        var get = Assert.Single(f.Facts.Endpoints, e =>
            e.TypeId == "CleanApi.Api.Controllers.UsersController" && e.HttpMethod == "GET");
        Assert.Equal("controller", get.Kind);
        Assert.Equal("Get", get.Method);
        Assert.Equal("api/users", get.Route);
        Assert.Equal(4, f.Facts.Endpoints.Count(e => e.Kind == "controller"));
    }

    [Fact]
    public void MinimalEndpoint()
    {
        var e = Assert.Single(f.Facts.Endpoints, x => x.Kind == "minimal");
        Assert.Equal("GET", e.HttpMethod);
        Assert.Equal("/health", e.Route);
        Assert.Null(e.TypeId);
        Assert.Null(e.Method);
    }
}
