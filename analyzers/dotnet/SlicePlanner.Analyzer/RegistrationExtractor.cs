using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SlicePlanner.Analyzer;

public static class RegistrationExtractor
{
    private const string ServiceCollection = "Microsoft.Extensions.DependencyInjection.IServiceCollection";
    private static readonly Dictionary<string, string> Lifetimes = new()
    {
        ["AddScoped"] = "Scoped", ["AddTransient"] = "Transient", ["AddSingleton"] = "Singleton",
    };

    /// <summary>
    /// Resolved call → (service, implementation, lifetime). When the framework types are unresolved
    /// (solution not restored) fall back to the syntax: the type arguments are the repo's own types.
    /// </summary>
    private static (string, string, string)? Resolve(InvocationExpressionSyntax inv, SemanticModel model)
    {
        if (model.GetSymbolInfo(inv).Symbol is IMethodSymbol m)
        {
            if (!Lifetimes.TryGetValue(m.Name, out var lt) || m.TypeArguments.Length is not (1 or 2)) return null;
            var receiver = m.ReducedFrom is not null ? m.ReceiverType : m.Parameters.FirstOrDefault()?.Type;
            if (receiver is null || Symbols.Id(receiver) != ServiceCollection) return null;
            return (Symbols.Id(m.TypeArguments[0]), Symbols.Id(m.TypeArguments[^1]), lt);
        }

        if (inv.Expression is not MemberAccessExpressionSyntax { Name: GenericNameSyntax g }) return null;
        if (!Lifetimes.TryGetValue(g.Identifier.Text, out var lifetime)) return null;
        var args = g.TypeArgumentList.Arguments;
        if (args.Count is not (1 or 2)) return null;
        var types = args.Select(a => model.GetTypeInfo(a).Type).ToList();
        if (types.Any(t => t is null || t.TypeKind == TypeKind.Error)) return null;
        return (Symbols.Id(types[0]!), Symbols.Id(types[^1]!), lifetime);
    }

    /// <summary>Finds services.Add{Lifetime}&lt;TService[, TImpl]&gt;() calls on IServiceCollection.</summary>
    public static IEnumerable<RegistrationFact> Extract(Project project, Compilation compilation, string repoRoot)
    {
        foreach (var tree in compilation.SyntaxTrees)
        {
            var model = compilation.GetSemanticModel(tree);
            foreach (var inv in tree.GetRoot().DescendantNodes().OfType<InvocationExpressionSyntax>())
            {
                if (Resolve(inv, model) is not { } found) continue;
                var (service, implementation, lifetime) = found;
                yield return new RegistrationFact(
                    service, implementation, lifetime,
                    Symbols.RelativePath(tree.FilePath, repoRoot),
                    inv.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
            }
        }
    }
}
