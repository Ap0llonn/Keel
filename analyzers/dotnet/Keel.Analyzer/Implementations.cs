using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Keel.Analyzer;

/// <summary>
/// Which solution methods implement an interface member or override a virtual/abstract one, bound by Roslyn.
/// Keys are strings so a call in one project matches an implementation in a project it does not reference
/// (Application calls IOrderRepository; Infrastructure implements it).
/// </summary>
public static class Implementations
{
    /// <summary>
    /// The containing type as bound (closed generics kept: <c>IRepo&lt;Order&gt;</c> differs from <c>IRepo&lt;User&gt;</c>)
    /// plus the original definition's signature.
    /// </summary>
    public static string Key(IMethodSymbol target) =>
        target.ContainingType.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat) + "::" + Symbols.Signature(target.OriginalDefinition);

    /// <summary>Whether a call to <paramref name="target"/> can land in another method.</summary>
    public static bool IsDispatched(IMethodSymbol target) =>
        target.ContainingType.TypeKind == TypeKind.Interface || target.IsVirtual || target.IsAbstract;

    public static IReadOnlyDictionary<string, IReadOnlyList<TargetFact>> Collect(
        IEnumerable<Compilation> compilations, ISet<string> solutionIds)
    {
        var table = new Dictionary<string, HashSet<TargetFact>>();
        void Add(IMethodSymbol target, IMethodSymbol impl)
        {
            var fact = new TargetFact(Symbols.Id(impl.ContainingType), Symbols.Signature(impl.OriginalDefinition));
            if (!solutionIds.Contains(fact.TypeId)) return;
            var key = Key(target);
            if (!table.TryGetValue(key, out var set)) table[key] = set = [];
            set.Add(fact);
        }

        foreach (var type in compilations.SelectMany(SourceTypes))
        {
            if (type.TypeKind is not (TypeKind.Class or TypeKind.Struct) || !solutionIds.Contains(Symbols.Id(type))) continue;

            foreach (var iface in type.AllInterfaces.Where(i => solutionIds.Contains(Symbols.Id(i))))
            foreach (var member in iface.GetMembers().OfType<IMethodSymbol>())
                if (type.FindImplementationForInterfaceMember(member) is IMethodSymbol { IsAbstract: false } impl)
                    Add(member, impl);

            foreach (var method in type.GetMembers().OfType<IMethodSymbol>().Where(m => m.IsOverride && !m.IsAbstract))
                for (var ancestor = method.OverriddenMethod; ancestor is not null; ancestor = ancestor.OverriddenMethod)
                    Add(ancestor, method);
        }

        return table.ToDictionary(
            e => e.Key,
            e => (IReadOnlyList<TargetFact>)e.Value
                .OrderBy(t => t.TypeId, StringComparer.Ordinal)
                .ThenBy(t => t.Signature, StringComparer.Ordinal)
                .ToList());
    }

    private static IEnumerable<INamedTypeSymbol> SourceTypes(Compilation compilation) =>
        compilation.SyntaxTrees.SelectMany(tree =>
        {
            var model = compilation.GetSemanticModel(tree);
            return tree.GetRoot().DescendantNodes().OfType<BaseTypeDeclarationSyntax>()
                .Select(d => model.GetDeclaredSymbol(d))
                .OfType<INamedTypeSymbol>();
        });
}
