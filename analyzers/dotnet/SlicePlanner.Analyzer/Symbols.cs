using Microsoft.CodeAnalysis;

namespace SlicePlanner.Analyzer;

internal static class Symbols
{
    /// <summary>Fully-qualified metadata name without global::, generic arity kept (Repository`1).</summary>
    public static string Id(ITypeSymbol type)
    {
        if (type is INamedTypeSymbol named)
        {
            named = named.OriginalDefinition;
            var prefix = named.ContainingType is not null
                ? Id(named.ContainingType) + "."
                : named.ContainingNamespace is { IsGlobalNamespace: false } ns ? ns.ToDisplayString() + "." : "";
            return prefix + named.MetadataName;
        }
        return type.ToDisplayString();
    }

    public static string RelativePath(string path, string repoRoot) =>
        Path.GetRelativePath(repoRoot, path).Replace('\\', '/');
}
