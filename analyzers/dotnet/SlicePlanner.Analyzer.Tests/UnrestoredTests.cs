namespace SlicePlanner.Analyzer.Tests;

/// <summary>A fresh clone has no obj/ folders: framework types do not resolve.</summary>
public class UnrestoredTests
{
    private static async Task<FactsDocument> AnalyzeUnrestoredCopy()
    {
        var target = Path.Combine(Path.GetTempPath(), "sp-unrestored-" + Guid.NewGuid().ToString("N"));
        Copy(CleanApiFixture.FixtureRoot, target);
        return await FactsBuilder.BuildAsync(Path.Combine(target, "CleanApi.sln"), target);
    }

    private static void Copy(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (var f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)));
        foreach (var d in Directory.GetDirectories(from))
        {
            var name = Path.GetFileName(d);
            if (name is "bin" or "obj" or ".planner") continue;
            Copy(d, Path.Combine(to, name));
        }
    }

    [Fact]
    public async Task Registrations_FoundWithoutRestore()
    {
        var facts = await AnalyzeUnrestoredCopy();
        Assert.Equal(4, facts.Registrations.Count);
        Assert.Contains(facts.Registrations, r =>
            r.Service == "CleanApi.Application.Supervisors.IUserSupervisor" && r.Lifetime == "Scoped");
    }

    [Fact]
    public async Task Diagnostics_SuggestRestore()
    {
        var facts = await AnalyzeUnrestoredCopy();
        Assert.Contains(facts.Diagnostics, d => d.Contains("CleanApi.Api") && d.Contains("dotnet restore"));
    }
}
