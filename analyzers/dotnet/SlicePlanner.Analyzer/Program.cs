using System.Text.Json;
using SlicePlanner.Analyzer;

string? solution = null, repoRoot = null, output = null;
for (var i = 0; i < args.Length; i++)
{
    switch (args[i])
    {
        case "--solution" when i + 1 < args.Length: solution = args[++i]; break;
        case "--repo-root" when i + 1 < args.Length: repoRoot = args[++i]; break;
        case "--out" when i + 1 < args.Length: output = args[++i]; break;
        default:
            Console.Error.WriteLine($"Unknown argument: {args[i]}");
            return 2;
    }
}
if (solution is null || repoRoot is null)
{
    Console.Error.WriteLine("Usage: SlicePlanner.Analyzer --solution <path> --repo-root <path> [--out <file>]");
    return 2;
}

FactsDocument facts;
try
{
    facts = await FactsBuilder.BuildAsync(solution, repoRoot);
}
catch (Exception e)
{
    Console.Error.WriteLine($"Could not open {solution}: {e.Message}");
    return 3;
}

var json = JsonSerializer.Serialize(facts, new JsonSerializerOptions
{
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    WriteIndented = true,
});
if (output is null) Console.WriteLine(json);
else await File.WriteAllTextAsync(output, json);
return 0;
