namespace SlicePlanner.Analyzer;

public static class FactsBuilder
{
    public static async Task<FactsDocument> BuildAsync(string solutionPath, string repoRoot)
    {
        repoRoot = Path.GetFullPath(repoRoot);
        var (solution, diagnostics) = await SolutionLoader.LoadAsync(solutionPath);

        var compiled = new List<(Microsoft.CodeAnalysis.Project Project, Microsoft.CodeAnalysis.Compilation Compilation)>();
        foreach (var project in solution.Projects.Where(p => p.Language == "C#"))
        {
            if (project.FilePath is { } csproj
                && !File.Exists(Path.Combine(Path.GetDirectoryName(csproj)!, "obj", "project.assets.json")))
                diagnostics = [.. diagnostics,
                    $"Warning: {project.Name} has not been restored; run `dotnet restore` for complete results"];
            var compilation = await project.GetCompilationAsync();
            if (compilation is null) { diagnostics = [.. diagnostics, $"Warning: no compilation for {project.Name}"]; continue; }
            compiled.Add((project, compilation));
        }

        var solutionIds = compiled.SelectMany(c => TypeExtractor.DeclaredIds(c.Compilation)).ToHashSet();
        var types = new Dictionary<string, TypeFact>();
        var registrations = new List<RegistrationFact>();
        var endpoints = new List<EndpointFact>();
        var projects = new Dictionary<string, ProjectFact>();

        foreach (var (project, compilation) in compiled)
        {
            projects.TryAdd(project.Name, new ProjectFact(
                project.Name,
                project.FilePath is null ? "" : Symbols.RelativePath(project.FilePath, repoRoot),
                project.ProjectReferences
                    .Select(r => solution.GetProject(r.ProjectId)?.Name)
                    .OfType<string>()
                    .Distinct()
                    .ToList()));
            foreach (var t in TypeExtractor.Extract(project, compilation, repoRoot, solutionIds))
                types.TryAdd(t.Id, t);
            registrations.AddRange(RegistrationExtractor.Extract(project, compilation, repoRoot));
            endpoints.AddRange(EndpointExtractor.Extract(project, compilation, repoRoot));
        }

        return new FactsDocument(
            SchemaVersion: 1,
            SolutionPath: Symbols.RelativePath(Path.GetFullPath(solutionPath), repoRoot),
            Projects: projects.Values.ToList(),
            Types: types.Values.OrderBy(t => t.Id, StringComparer.Ordinal).ToList(),
            Registrations: registrations.Distinct().ToList(), // multi-targeted projects load once per TFM
            Endpoints: endpoints.Distinct().ToList(),
            Diagnostics: diagnostics);
    }
}
