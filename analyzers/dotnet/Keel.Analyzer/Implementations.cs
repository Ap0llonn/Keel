using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Keel.Analyzer;

/// <summary>
/// Which solution methods a call to an interface member or a virtual/abstract method can land in, bound by Roslyn.
/// Keys and type names are strings so a call in one project matches an implementation in a project it does not
/// reference (Application calls IOrderRepository; Infrastructure implements it). Anything that cannot be matched
/// exactly (open generics, base calls, explicit implementations) is left out: better not drillable than wrong.
/// </summary>
public sealed class ImplementationTable
{
    public static readonly ImplementationTable Empty = new(new Dictionary<string, IReadOnlyList<Entry>>());

    /// <summary>An implementing method and the fully-qualified names of every type a receiver must have to reach it.</summary>
    internal sealed record Entry(TargetFact Target, IReadOnlySet<string> ReachableThrough);

    private readonly IReadOnlyDictionary<string, IReadOnlyList<Entry>> _entries;

    internal ImplementationTable(IReadOnlyDictionary<string, IReadOnlyList<Entry>> entries) => _entries = entries;

    /// <summary>
    /// The containing type as bound (closed generics kept: <c>IRepo&lt;Order&gt;</c> differs from <c>IRepo&lt;User&gt;</c>)
    /// plus the original definition's signature.
    /// </summary>
    public static string Key(IMethodSymbol target) =>
        Name(target.ContainingType) + "::" + Symbols.Signature(target.OriginalDefinition);

    internal static string Name(ITypeSymbol type) => type.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat);

    /// <summary>
    /// The solution methods a call to <paramref name="bound"/> on a receiver of static type <paramref name="receiver"/>
    /// can run, sorted by type id; empty for concrete targets and whenever the match would not be exact.
    /// </summary>
    public IReadOnlyList<TargetFact> For(IMethodSymbol bound, ITypeSymbol? receiver)
    {
        var dispatched = bound.ContainingType.TypeKind == TypeKind.Interface || bound.IsVirtual || bound.IsAbstract || bound.IsOverride;
        if (!dispatched || receiver is null || HasTypeParameter(bound.ContainingType) || HasTypeParameter(receiver)) return [];
        if (!_entries.TryGetValue(Key(bound), out var entries)) return [];
        var name = Name(receiver);
        return entries.Where(e => e.ReachableThrough.Contains(name)).Select(e => e.Target).ToList();
    }

    internal static bool HasTypeParameter(ITypeSymbol type) => type switch
    {
        ITypeParameterSymbol => true,
        IArrayTypeSymbol a => HasTypeParameter(a.ElementType),
        IPointerTypeSymbol p => HasTypeParameter(p.PointedAtType),
        INamedTypeSymbol n => n.TypeArguments.Any(HasTypeParameter) || (n.ContainingType is { } c && HasTypeParameter(c)),
        _ => false,
    };
}

public static class Implementations
{
    /// <summary>
    /// For every concrete solution type: the method each solution interface member and each overridden method
    /// resolves to in that type, reachable through that type, its base types and its interfaces.
    /// </summary>
    public static ImplementationTable Collect(IEnumerable<Compilation> compilations, ISet<string> solutionIds)
    {
        var table = new Dictionary<string, Dictionary<TargetFact, HashSet<string>>>();
        var seen = new HashSet<INamedTypeSymbol>(SymbolEqualityComparer.Default);

        foreach (var type in compilations.SelectMany(SourceTypes))
        {
            // Only instantiable types run code; abstract ones are reached through their concrete subclasses.
            if (type.TypeKind is not (TypeKind.Class or TypeKind.Struct) || type.IsAbstract || type.IsStatic) continue;
            if (!seen.Add(type) || !solutionIds.Contains(Symbols.Id(type))) continue;

            var reachable = new[] { type }.Concat(BaseTypes(type)).Concat(type.AllInterfaces)
                .Select(ImplementationTable.Name)
                .ToHashSet();

            void Add(IMethodSymbol target, IMethodSymbol impl)
            {
                if (impl.IsAbstract || impl.MethodKind != MethodKind.Ordinary) return;   // drops explicit implementations
                if (ImplementationTable.HasTypeParameter(target.ContainingType)) return;
                var fact = new TargetFact(Symbols.Id(impl.ContainingType), Symbols.Signature(impl.OriginalDefinition));
                if (!solutionIds.Contains(fact.TypeId)) return;
                var key = ImplementationTable.Key(target);
                if (!table.TryGetValue(key, out var byTarget)) table[key] = byTarget = [];
                if (!byTarget.TryGetValue(fact, out var through)) byTarget[fact] = through = [];
                through.UnionWith(reachable);
            }

            foreach (var iface in type.AllInterfaces.Where(i => solutionIds.Contains(Symbols.Id(i))))
            foreach (var member in iface.GetMembers().OfType<IMethodSymbol>().Where(m => m.MethodKind == MethodKind.Ordinary))
                if (type.FindImplementationForInterfaceMember(member) is IMethodSymbol impl)
                    Add(member, MostDerived(type, impl));

            // The last override of each virtual chain, as seen from this type.
            var overridden = new HashSet<IMethodSymbol>(SymbolEqualityComparer.Default);
            foreach (var declaring in new[] { type }.Concat(BaseTypes(type)))
            foreach (var method in declaring.GetMembers().OfType<IMethodSymbol>().Where(m => m.IsOverride))
            {
                if (overridden.Contains(method.OriginalDefinition)) continue;
                for (var ancestor = method.OverriddenMethod; ancestor is not null; ancestor = ancestor.OverriddenMethod)
                {
                    overridden.Add(ancestor.OriginalDefinition);
                    Add(ancestor, method);
                }
            }
        }

        return new ImplementationTable(table.ToDictionary(
            e => e.Key,
            e => (IReadOnlyList<ImplementationTable.Entry>)e.Value
                .Select(kv => new ImplementationTable.Entry(kv.Key, kv.Value))
                .OrderBy(x => x.Target.TypeId, StringComparer.Ordinal)
                .ThenBy(x => x.Target.Signature, StringComparer.Ordinal)
                .ToList()));
    }

    /// <summary>The override of <paramref name="impl"/> that runs on an instance of <paramref name="type"/>.</summary>
    private static IMethodSymbol MostDerived(INamedTypeSymbol type, IMethodSymbol impl)
    {
        if (!(impl.IsVirtual || impl.IsAbstract || impl.IsOverride)) return impl;
        foreach (var declaring in new[] { type }.Concat(BaseTypes(type)))
        foreach (var method in declaring.GetMembers(impl.Name).OfType<IMethodSymbol>())
            for (var m = method; m is not null; m = m.OverriddenMethod)
                if (SymbolEqualityComparer.Default.Equals(m.OriginalDefinition, impl.OriginalDefinition))
                    return method;
        return impl;
    }

    private static IEnumerable<INamedTypeSymbol> BaseTypes(INamedTypeSymbol type)
    {
        for (var b = type.BaseType; b is not null; b = b.BaseType) yield return b;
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
