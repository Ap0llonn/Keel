using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SlicePlanner.Analyzer;

public static class EndpointExtractor
{
    private static readonly string[] Verbs = ["Get", "Post", "Put", "Delete", "Patch"];

    public static IEnumerable<EndpointFact> Extract(Project project, Compilation compilation, string repoRoot)
    {
        foreach (var tree in compilation.SyntaxTrees)
        {
            var model = compilation.GetSemanticModel(tree);
            var root = tree.GetRoot();
            var file = Symbols.RelativePath(tree.FilePath, repoRoot);

            foreach (var decl in root.DescendantNodes().OfType<ClassDeclarationSyntax>())
            {
                if (model.GetDeclaredSymbol(decl) is not INamedTypeSymbol type || !IsController(type)) continue;
                var classRoute = Template(type.GetAttributes(), "Route") ?? "";
                foreach (var method in decl.Members.OfType<MethodDeclarationSyntax>())
                {
                    if (model.GetDeclaredSymbol(method) is not IMethodSymbol m) continue;
                    if (m.DeclaredAccessibility != Accessibility.Public) continue;
                    foreach (var attr in m.GetAttributes())
                    {
                        var name = TypeExtractor.AttributeName(attr);
                        var verb = Verbs.FirstOrDefault(v => name == "Http" + v);
                        if (verb is null) continue;
                        var route = JoinRoute(classRoute, Arg(attr), type.Name, m.Name);
                        yield return new EndpointFact("controller", Symbols.Id(type), m.Name, verb.ToUpperInvariant(),
                            route, file, method.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
                    }
                }
            }

            foreach (var inv in root.DescendantNodes().OfType<InvocationExpressionSyntax>())
            {
                var name = inv.Expression switch
                {
                    MemberAccessExpressionSyntax ma => ma.Name.Identifier.Text,
                    IdentifierNameSyntax id => id.Identifier.Text,
                    _ => null,
                };
                var verb = Verbs.FirstOrDefault(v => name == "Map" + v);
                if (verb is null) continue;
                if (inv.ArgumentList.Arguments.FirstOrDefault()?.Expression is not LiteralExpressionSyntax lit
                    || !lit.IsKind(SyntaxKind.StringLiteralExpression)) continue;
                yield return new EndpointFact("minimal", null, null, verb.ToUpperInvariant(), lit.Token.ValueText,
                    file, inv.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
            }
        }
    }

    private static bool IsController(INamedTypeSymbol type)
    {
        if (type.GetAttributes().Any(a => TypeExtractor.AttributeName(a) == "ApiController")) return true;
        for (var b = type.BaseType; b is not null; b = b.BaseType)
            if (Symbols.Id(b) == "Microsoft.AspNetCore.Mvc.ControllerBase") return true;
        return false;
    }

    private static string? Template(IEnumerable<AttributeData> attrs, string name) =>
        attrs.Where(a => TypeExtractor.AttributeName(a) == name).Select(Arg).FirstOrDefault(t => t is not null);

    private static string? Arg(AttributeData a) =>
        a.ConstructorArguments.FirstOrDefault().Value as string;

    private static string JoinRoute(string classRoute, string? methodRoute, string typeName, string methodName)
    {
        var controller = typeName.EndsWith("Controller") ? typeName[..^"Controller".Length] : typeName;
        string Expand(string s) => s
            .Replace("[controller]", controller.ToLowerInvariant())
            .Replace("[action]", methodName.ToLowerInvariant());
        var parts = new[] { classRoute, methodRoute ?? "" }
            .Select(Expand)
            .Select(p => p.Trim('/'))
            .Where(p => p.Length > 0);
        return string.Join('/', parts);
    }
}
