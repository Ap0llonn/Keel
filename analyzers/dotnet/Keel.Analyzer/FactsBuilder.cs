using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;

namespace Keel.Analyzer;

public static partial class FactsBuilder
{
    /// <summary>Multi-targeted projects load as "Lib(net8.0)"; the real project name is "Lib".</summary>
    public static string ProjectName(string raw) => TfmSuffix().Replace(raw, "");

    [GeneratedRegex(@"\s*\([^()]*\)$")]
    private static partial Regex TfmSuffix();

    private static bool IsTestProject(Project project)
    {
        if (project.FilePath is null || !File.Exists(project.FilePath)) return false;
        var xml = File.ReadAllText(project.FilePath);
        return xml.Contains("Microsoft.NET.Test.Sdk", StringComparison.OrdinalIgnoreCase)
               || Regex.IsMatch(xml, @"<IsTestProject>\s*true\s*</IsTestProject>", RegexOptions.IgnoreCase);
    }

    public static async Task<FactsDocument> BuildAsync(string solutionPath, string repoRoot)
    {
        repoRoot = Path.GetFullPath(repoRoot);
        var (solution, loadDiagnostics) = await SolutionLoader.LoadAsync(solutionPath);
        var diagnostics = loadDiagnostics.ToList();

        // One entry per project file: multi-targeted projects appear once per TFM.
        var unique = solution.Projects
            .Where(p => p.Language == LanguageNames.CSharp)
            .GroupBy(p => p.FilePath ?? p.Name)
            .Select(g => g.First())
            .ToList();

        var compiled = new List<(Project Project, Compilation Compilation)>();
        foreach (var project in unique)
        {
            var name = ProjectName(project.Name);
            if (IsTestProject(project))
            {
                diagnostics.Add($"Info: Skipped test project {name}");
                continue;
            }
            if (project.FilePath is { } csproj
                && !File.Exists(Path.Combine(Path.GetDirectoryName(csproj)!, "obj", "project.assets.json")))
                diagnostics.Add($"Warning: {name} has not been restored; run `dotnet restore` for complete results");

            var compilation = await project.GetCompilationAsync();
            if (compilation is null) { diagnostics.Add($"Warning: no compilation for {name}"); continue; }
            compiled.Add((project, compilation));
        }

        var solutionIds = compiled.SelectMany(c => TypeExtractor.DeclaredIds(c.Compilation)).ToHashSet();
        // Over all compilations before extracting: a project calls interfaces implemented in projects it cannot see.
        var implementations = Implementations.Collect(compiled.Select(c => c.Compilation), solutionIds);
        var handlers = Handlers.Collect(compiled.Select(c => c.Compilation), solutionIds);
        var analyzed = compiled.Select(c => ProjectName(c.Project.Name)).ToHashSet();
        var types = new Dictionary<string, TypeFact>();
        var registrations = new List<RegistrationFact>();
        var endpoints = new List<EndpointFact>();
        var projects = new Dictionary<string, ProjectFact>();

        foreach (var (project, compilation) in compiled)
        {
            var name = ProjectName(project.Name);
            projects.TryAdd(name, new ProjectFact(
                name,
                project.FilePath is null ? "" : Symbols.RelativePath(project.FilePath, repoRoot),
                project.ProjectReferences
                    .Select(r => solution.GetProject(r.ProjectId)?.Name)
                    .OfType<string>()
                    .Select(ProjectName)
                    .Where(analyzed.Contains)
                    .Distinct()
                    .ToList()));
            foreach (var t in TypeExtractor.Extract(project, compilation, repoRoot, solutionIds, implementations, diagnostics, handlers))
                types.TryAdd(t.Id, t with { Project = name });
            registrations.AddRange(RegistrationExtractor.Extract(project, compilation, repoRoot));
            endpoints.AddRange(EndpointExtractor.Extract(project, compilation, repoRoot));
        }

        return new FactsDocument(
            SchemaVersion: 3,
            Language: "csharp",
            SolutionPath: Symbols.RelativePath(Path.GetFullPath(solutionPath), repoRoot),
            Projects: projects.Values.ToList(),
            Types: types.Values.OrderBy(t => t.Id, StringComparer.Ordinal).ToList(),
            Registrations: registrations.Distinct().ToList(),
            Endpoints: endpoints.Distinct().ToList(),
            Diagnostics: diagnostics);
    }
}
