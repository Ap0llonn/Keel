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

    /// <summary>Finds services.Add{Lifetime}&lt;TService[, TImpl]&gt;() calls on IServiceCollection.</summary>
    public static IEnumerable<RegistrationFact> Extract(Project project, Compilation compilation, string repoRoot)
    {
        foreach (var tree in compilation.SyntaxTrees)
        {
            var model = compilation.GetSemanticModel(tree);
            foreach (var inv in tree.GetRoot().DescendantNodes().OfType<InvocationExpressionSyntax>())
            {
                if (model.GetSymbolInfo(inv).Symbol is not IMethodSymbol m) continue;
                if (!Lifetimes.TryGetValue(m.Name, out var lifetime)) continue;
                if (m.TypeArguments.Length is not (1 or 2)) continue;
                var receiver = m.ReducedFrom is not null ? m.ReceiverType : m.Parameters.FirstOrDefault()?.Type;
                if (receiver is null || Symbols.Id(receiver) != ServiceCollection) continue;

                var service = Symbols.Id(m.TypeArguments[0]);
                var implementation = Symbols.Id(m.TypeArguments[^1]);
                yield return new RegistrationFact(
                    service, implementation, lifetime,
                    Symbols.RelativePath(tree.FilePath, repoRoot),
                    inv.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
            }
        }
    }
}
