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

    /// <summary>
    /// Method key, unique within a type: <c>Name(T1, T2)</c>, with the type parameters as declared
    /// (<c>Get&lt;T&gt;(string)</c>) and ref kinds (<c>R(ref int)</c>); parameter types of the original definition,
    /// minimally qualified.
    /// </summary>
    public static string Signature(IMethodSymbol m)
    {
        var def = m.OriginalDefinition;
        var generics = def.TypeParameters.Length == 0 ? "" : $"<{string.Join(", ", def.TypeParameters.Select(t => t.Name))}>";
        var types = def.Parameters.Select(p => RefKindPrefix(p.RefKind) + p.Type.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat));
        return $"{def.Name}{generics}({string.Join(", ", types)})";
    }

    private static string RefKindPrefix(RefKind kind) => kind switch
    {
        RefKind.Ref => "ref ",
        RefKind.Out => "out ",
        RefKind.In => "in ",
        RefKind.RefReadOnlyParameter => "ref readonly ",
        _ => "",
    };

    public static string RelativePath(string path, string repoRoot) =>
        Path.GetRelativePath(repoRoot, path).Replace('\\', '/');
}
