namespace SlicePlanner.Analyzer.Tests;

[Collection("CleanApi")]
public class TypeExtractorTests(CleanApiFixture f)
{
    private const string Sup = "CleanApi.Application.Supervisors.";

    [Fact]
    public void Facts_ReportCsharpLanguage()
    {
        Assert.Equal("csharp", f.Facts.Language);
        var json = System.Text.Json.JsonSerializer.Serialize(f.Facts, new System.Text.Json.JsonSerializerOptions
        {
            PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
        });
        Assert.Contains("\"language\":\"csharp\"", json);
    }

    [Fact]
    public void Projects_HaveReferences()
    {
        var api = f.Facts.Projects.Single(p => p.Name == "CleanApi.Api");
        Assert.Contains("CleanApi.Application", api.References);
        Assert.Contains("CleanApi.Infrastructure", api.References);
    }

    [Fact]
    public void PartialType_EmittedOnce()
    {
        var sup = Assert.Single(f.Facts.Types, t => t.Id == Sup + "UserSupervisor");
        Assert.Contains(sup.Methods, m => m.Name == "CreateAsync");
        Assert.Contains(sup.Methods, m => m.Name == "GetAsync");
        Assert.Equal("src/CleanApi.Application/Supervisors/UserSupervisor.cs", sup.File);
    }

    [Fact]
    public void GenericBase_UsesMetadataName()
    {
        var repo = f.Type("CleanApi.Infrastructure.Repositories.UserRepository");
        Assert.Equal("CleanApi.Infrastructure.Repositories.Repository`1", repo.BaseType);
        Assert.Contains(f.Facts.Types, t => t.Name == "Repository`1");
    }

    [Fact]
    public void Controller_HasAttributesAndCtorDeps()
    {
        var c = f.Type("CleanApi.Api.Controllers.UsersController");
        Assert.Contains("ApiController", c.Attributes);
        Assert.Contains("Route", c.Attributes);
        Assert.Equal([Sup + "IUserSupervisor"], c.ConstructorDependencies);
    }

    [Fact]
    public void BodyKinds()
    {
        Assert.Equal("notImplemented", f.Type(Sup + "ProductSupervisor").Methods.Single(m => m.Name == "CreateAsync").BodyKind);
        Assert.All(f.Type(Sup + "IUserSupervisor").Methods, m => Assert.Equal("none", m.BodyKind));
        Assert.All(f.Type(Sup + "UserSupervisor").Methods, m => Assert.Equal("implemented", m.BodyKind));
    }

    [Fact]
    public void Records_HavePositionalProperties_AndNoImplicitMembers()
    {
        var dto = f.Type("CleanApi.Application.Dtos.UserDto");
        Assert.Equal("record", dto.Kind);
        Assert.Equal(["Id", "Name"], dto.Properties.Select(p => p.Name));
        Assert.Empty(dto.Methods);
        Assert.Empty(dto.ConstructorDependencies);
        Assert.Empty(dto.Interfaces);
    }

    [Fact]
    public void References_AreInSolutionOnly()
    {
        var sup = f.Type(Sup + "UserSupervisor");
        Assert.Contains("CleanApi.Application.Dtos.UserDto", sup.References);
        Assert.Contains("CleanApi.Application.Abstractions.IUserRepository", sup.References);
        Assert.DoesNotContain(sup.References, r => r.StartsWith("System."));
    }

    [Fact]
    public void References_IgnoreOwnBaseList()
    {
        Assert.DoesNotContain(Sup + "IUserSupervisor", f.Type(Sup + "UserSupervisor").References);
        var repo = f.Type("CleanApi.Infrastructure.Repositories.UserRepository");
        Assert.DoesNotContain("CleanApi.Infrastructure.Repositories.Repository`1", repo.References);
        Assert.DoesNotContain("CleanApi.Application.Abstractions.IUserRepository", repo.References);
        Assert.Contains("CleanApi.Domain.Entities.User", repo.References); // still used in FindAsync
        // Type arguments inside a base list are still real uses.
        Assert.Contains("CleanApi.Application.Dtos.UserDto", f.Type("CleanApi.Application.Queries.GetUserQuery").References);
    }

    [Fact]
    public void Paths_AreRepoRelativeForwardSlashes()
    {
        Assert.All(f.Facts.Types, t =>
        {
            Assert.DoesNotContain('\\', t.File);
            Assert.False(t.File.StartsWith('/'));
        });
    }

    [Fact]
    public void Program_NotEmitted() => Assert.DoesNotContain(f.Facts.Types, t => t.Name == "Program");
}
