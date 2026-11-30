using Keel.Analyzer;

namespace Keel.Analyzer.Tests;

/// <summary>Analyzes the CleanApi fixture once and shares the facts across tests.</summary>
public sealed class CleanApiFixture
{
    public static readonly string RepoRoot = FindRepoRoot();
    public static string FixtureRoot => Path.Combine(RepoRoot, "fixtures", "dotnet", "CleanApi");
    public static string SolutionPath => Path.Combine(FixtureRoot, "CleanApi.sln");

    public FactsDocument Facts { get; } =
        FactsBuilder.BuildAsync(SolutionPath, FixtureRoot).GetAwaiter().GetResult();

    public TypeFact Type(string id) => Facts.Types.Single(t => t.Id == id);

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "fixtures"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("repo root not found");
    }
}

[CollectionDefinition("CleanApi")]
public sealed class CleanApiCollection : ICollectionFixture<CleanApiFixture> { }

/// <summary>Analyzes the FolderApi fixture (single project, real MediatR package) once.</summary>
public sealed class FolderApiFixture
{
    public static string FixtureRoot => Path.Combine(CleanApiFixture.RepoRoot, "fixtures", "dotnet", "FolderApi");

    public FactsDocument Facts { get; } =
        FactsBuilder.BuildAsync(Path.Combine(FixtureRoot, "FolderApi.csproj"), FixtureRoot).GetAwaiter().GetResult();

    public TypeFact Type(string id) => Facts.Types.Single(t => t.Id == id);
}

[CollectionDefinition("FolderApi")]
public sealed class FolderApiCollection : ICollectionFixture<FolderApiFixture> { }
