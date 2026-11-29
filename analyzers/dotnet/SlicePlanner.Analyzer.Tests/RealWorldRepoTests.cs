using System.Diagnostics;

namespace SlicePlanner.Analyzer.Tests;

/// <summary>Shapes real repositories have that the base fixture does not.</summary>
public class RealWorldRepoTests
{
    private static string CopyFixture(bool keepObj)
    {
        var target = Path.Combine(Path.GetTempPath(), "sp-rw-" + Guid.NewGuid().ToString("N"));
        Copy(CleanApiFixture.FixtureRoot, target, keepObj);
        return target;
    }

    private static void Copy(string from, string to, bool keepObj)
    {
        Directory.CreateDirectory(to);
        foreach (var f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)));
        foreach (var d in Directory.GetDirectories(from))
        {
            var name = Path.GetFileName(d);
            if (name is "bin" or ".planner" || (name == "obj" && !keepObj)) continue;
            Copy(d, Path.Combine(to, name), keepObj);
        }
    }

    [Fact]
    public async Task Slnx_IsOpened()
    {
        var root = CopyFixture(keepObj: true);
        File.Delete(Path.Combine(root, "CleanApi.sln"));
        File.WriteAllText(Path.Combine(root, "CleanApi.slnx"), """
            <Solution>
              <Folder Name="/src/">
                <Project Path="src/CleanApi.Api/CleanApi.Api.csproj" />
                <Project Path="src/CleanApi.Application/CleanApi.Application.csproj" />
              </Folder>
              <Project Path="src/CleanApi.Domain/CleanApi.Domain.csproj" />
              <Project Path="src/CleanApi.Infrastructure/CleanApi.Infrastructure.csproj" />
            </Solution>
            """);
        var facts = await FactsBuilder.BuildAsync(Path.Combine(root, "CleanApi.slnx"), root);
        Assert.Equal(4, facts.Projects.Count);
        Assert.Equal(4, facts.Registrations.Count);
        Assert.Equal("CleanApi.slnx", facts.SolutionPath);
    }

    [Theory]
    [InlineData("Lib(net8.0)", "Lib")]
    [InlineData("My.Lib (net10.0)", "My.Lib")]
    [InlineData("Plain", "Plain")]
    public void ProjectName_StripsTargetFramework(string raw, string expected) =>
        Assert.Equal(expected, FactsBuilder.ProjectName(raw));

    [Fact]
    public async Task TestProjects_AreSkipped()
    {
        var root = CopyFixture(keepObj: true);
        var dir = Path.Combine(root, "tests", "CleanApi.Tests");
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "CleanApi.Tests.csproj"), """
            <Project Sdk="Microsoft.NET.Sdk">
              <PropertyGroup><TargetFramework>net8.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
              <ItemGroup>
                <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.11.1" />
                <ProjectReference Include="../../src/CleanApi.Application/CleanApi.Application.csproj" />
              </ItemGroup>
            </Project>
            """);
        File.WriteAllText(Path.Combine(dir, "FakeUserRepository.cs"), """
            using CleanApi.Application.Abstractions;
            using CleanApi.Domain.Entities;
            namespace CleanApi.Tests;
            public class FakeUserRepository : IUserRepository
            {
                public Task<User?> FindAsync(int id) => Task.FromResult<User?>(null);
            }
            """);
        var add = Process.Start(new ProcessStartInfo("dotnet", ["sln", "CleanApi.sln", "add", Path.Combine(dir, "CleanApi.Tests.csproj")])
            { WorkingDirectory = root, RedirectStandardOutput = true })!;
        await add.WaitForExitAsync();
        Assert.Equal(0, add.ExitCode);

        var facts = await FactsBuilder.BuildAsync(Path.Combine(root, "CleanApi.sln"), root);
        Assert.DoesNotContain(facts.Types, t => t.Project == "CleanApi.Tests");
        Assert.DoesNotContain(facts.Projects, p => p.Name == "CleanApi.Tests");
        Assert.Contains(facts.Diagnostics, d => d.Contains("Skipped test project CleanApi.Tests"));
    }
}
