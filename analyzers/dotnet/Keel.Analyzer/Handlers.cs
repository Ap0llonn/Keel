using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Keel.Analyzer;

/// <summary>
/// Which solution MediatR handlers a message type reaches. Keys are fully-qualified message type names (closed
/// generics kept) so a sender in one project finds a handler in a project it does not reference.
/// </summary>
public sealed class HandlerTable
{
    public static readonly HandlerTable Empty = new(new Dictionary<string, IReadOnlyList<TargetFact>>());

    private readonly IReadOnlyDictionary<string, IReadOnlyList<TargetFact>> _handlers;

    internal HandlerTable(IReadOnlyDictionary<string, IReadOnlyList<TargetFact>> handlers) => _handlers = handlers;

    /// <summary>
    /// The <c>Handle</c> methods of the handlers of <paramref name="message"/>, sorted by type id; empty for
    /// <c>object</c>, <c>dynamic</c>, types with type parameters and messages no solution handler takes.
    /// </summary>
    public IReadOnlyList<TargetFact> For(ITypeSymbol message)
    {
        if (message is not INamedTypeSymbol || message.SpecialType == SpecialType.System_Object
            || ImplementationTable.HasTypeParameter(message)) return [];
        return _handlers.TryGetValue(ImplementationTable.Name(message), out var targets) ? targets : [];
    }
}

public static class Handlers
{
    /// <summary>MediatR handler interfaces (original definitions) and the message type is their first type argument.</summary>
    private static readonly HashSet<string> HandlerInterfaces =
        ["MediatR.IRequestHandler`2", "MediatR.IRequestHandler`1", "MediatR.INotificationHandler`1"];

    /// <summary>Every concrete solution class implementing a MediatR handler interface, keyed by its message type.</summary>
    public static HandlerTable Collect(IEnumerable<Compilation> compilations, ISet<string> solutionIds)
    {
        var table = new Dictionary<string, HashSet<TargetFact>>();
        var seen = new HashSet<INamedTypeSymbol>(SymbolEqualityComparer.Default);

        foreach (var type in compilations.SelectMany(SourceTypes))
        {
            if (type.TypeKind != TypeKind.Class || type.IsAbstract || type.IsStatic) continue;
            if (!seen.Add(type) || !solutionIds.Contains(Symbols.Id(type))) continue;

            foreach (var iface in type.AllInterfaces.Where(i => HandlerInterfaces.Contains(Symbols.Id(i))))
            {
                var message = iface.TypeArguments[0];
                if (ImplementationTable.HasTypeParameter(message)) continue;   // open generic handlers: not exact
                var handle = iface.GetMembers("Handle").OfType<IMethodSymbol>().FirstOrDefault();
                // Explicit implementations are not listed as methods, so they could not be drilled into.
                if (handle is null || type.FindImplementationForInterfaceMember(handle) is not IMethodSymbol
                    {
                        MethodKind: MethodKind.Ordinary, IsAbstract: false,
                    } impl) continue;
                var target = new TargetFact(Symbols.Id(impl.ContainingType), Symbols.Signature(impl.OriginalDefinition));
                if (!solutionIds.Contains(target.TypeId)) continue;
                var key = ImplementationTable.Name(message);
                if (!table.TryGetValue(key, out var targets)) table[key] = targets = [];
                targets.Add(target);
            }
        }

        return new HandlerTable(table.ToDictionary(
            e => e.Key,
            e => (IReadOnlyList<TargetFact>)e.Value
                .OrderBy(t => t.TypeId, StringComparer.Ordinal)
                .ThenBy(t => t.Signature, StringComparer.Ordinal)
                .ToList()));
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
