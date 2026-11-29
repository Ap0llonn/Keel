using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.MSBuild;

namespace SlicePlanner.Analyzer;

public static class SolutionLoader
{
    /// <summary>Opens a .sln, .slnx or .csproj. Partial load failures are returned as diagnostics.</summary>
    public static async Task<(Solution Solution, IReadOnlyList<string> Diagnostics)> LoadAsync(string path)
    {
        var diagnostics = new List<string>();
        var workspace = MSBuildWorkspace.Create();
        #pragma warning disable CS0618
        workspace.WorkspaceFailed += (_, e) => diagnostics.Add($"{e.Diagnostic.Kind}: {e.Diagnostic.Message}");
#pragma warning restore CS0618

        var full = Path.GetFullPath(path);
        var solution = full.EndsWith(".csproj", StringComparison.OrdinalIgnoreCase)
            ? (await workspace.OpenProjectAsync(full)).Solution
            : await workspace.OpenSolutionAsync(full);
        return (solution, diagnostics);
    }
}
