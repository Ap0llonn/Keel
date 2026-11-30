using Microsoft.CodeAnalysis;

namespace Keel.Analyzer;

public static class Symbols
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

    /// <summary>Method key: <c>Name(T1, T2)</c>, parameter types of the original definition, minimally qualified.</summary>
    public static string Signature(IMethodSymbol m)
    {
        var def = m.OriginalDefinition;
        var types = def.Parameters.Select(p => p.Type.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat));
        return $"{def.Name}({string.Join(", ", types)})";
    }

    public static string RelativePath(string path, string repoRoot) =>
        Path.GetRelativePath(repoRoot, path).Replace('\\', '/');
}
