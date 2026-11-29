using System.Xml.Linq;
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
        // Can fire from loader threads.
        workspace.WorkspaceFailed += (_, e) =>
        {
            lock (diagnostics) diagnostics.Add($"{e.Diagnostic.Kind}: {e.Diagnostic.Message}");
        };
#pragma warning restore CS0618

        var full = Path.GetFullPath(path);
        Solution solution;
        if (full.EndsWith(".csproj", StringComparison.OrdinalIgnoreCase))
            solution = (await workspace.OpenProjectAsync(full)).Solution;
        else if (full.EndsWith(".slnx", StringComparison.OrdinalIgnoreCase))
            solution = await OpenSlnxAsync(workspace, full);
        else
            solution = await workspace.OpenSolutionAsync(full);

        lock (diagnostics) return (solution, diagnostics.ToList());
    }

    /// <summary>The Roslyn version we target cannot read .slnx; open its projects one by one.</summary>
    private static async Task<Solution> OpenSlnxAsync(MSBuildWorkspace workspace, string slnx)
    {
        var dir = Path.GetDirectoryName(slnx)!;
        var projects = XDocument.Load(slnx)
            .Descendants("Project")
            .Select(p => (string?)p.Attribute("Path"))
            .OfType<string>()
            .Select(p => Path.GetFullPath(Path.Combine(dir, p.Replace('\\', Path.DirectorySeparatorChar))))
            .Where(p => p.EndsWith(".csproj", StringComparison.OrdinalIgnoreCase));

        foreach (var project in projects)
        {
            var loaded = workspace.CurrentSolution.Projects.Any(p =>
                string.Equals(p.FilePath, project, StringComparison.OrdinalIgnoreCase));
            if (!loaded) await workspace.OpenProjectAsync(project);
        }
        return workspace.CurrentSolution;
    }
}
