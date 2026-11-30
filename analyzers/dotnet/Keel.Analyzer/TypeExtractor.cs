using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Keel.Analyzer;

public static class TypeExtractor
{
    /// <summary>
    /// Extracts every type declared in source in this project. <paramref name="solutionTypeIds"/>
    /// restricts <c>references</c> to in-solution types; pass null to keep all. <paramref name="implementations"/>
    /// comes from <see cref="Implementations.Collect"/> over the whole solution; null collects this compilation only.
    /// A flow that fails to build is left null with a warning in <paramref name="diagnostics"/>.
    /// </summary>
    public static IEnumerable<TypeFact> Extract(
        Project project, Compilation compilation, string repoRoot, ISet<string>? solutionTypeIds = null,
        ImplementationTable? implementations = null, ICollection<string>? diagnostics = null, HandlerTable? handlers = null)
    {
        diagnostics ??= new List<string>();
        var seen = new HashSet<INamedTypeSymbol>(SymbolEqualityComparer.Default);
        implementations ??= Implementations.Collect([compilation], solutionTypeIds ?? DeclaredIds(compilation).ToHashSet());
        handlers ??= Handlers.Collect([compilation], solutionTypeIds ?? DeclaredIds(compilation).ToHashSet());
        foreach (var tree in compilation.SyntaxTrees)
        {
            var model = compilation.GetSemanticModel(tree);
            foreach (var decl in tree.GetRoot().DescendantNodes().OfType<BaseTypeDeclarationSyntax>())
            {
                if (model.GetDeclaredSymbol(decl) is not INamedTypeSymbol symbol) continue;
                if (symbol.IsImplicitlyDeclared || !seen.Add(symbol)) continue;
                yield return Build(symbol, project, compilation, repoRoot, solutionTypeIds, implementations, handlers, diagnostics);
            }
        }
    }

    /// <summary>All type ids declared in source in this compilation.</summary>
    public static IEnumerable<string> DeclaredIds(Compilation compilation) =>
        compilation.SyntaxTrees.SelectMany(tree =>
        {
            var model = compilation.GetSemanticModel(tree);
            return tree.GetRoot().DescendantNodes().OfType<BaseTypeDeclarationSyntax>()
                .Select(d => model.GetDeclaredSymbol(d))
                .OfType<INamedTypeSymbol>()
                .Select(Symbols.Id);
        });

    private static TypeFact Build(
        INamedTypeSymbol t, Project project, Compilation compilation, string repoRoot, ISet<string>? solutionIds,
        ImplementationTable implementations, HandlerTable handlers, ICollection<string> diagnostics)
    {
        var id = Symbols.Id(t);
        var files = t.DeclaringSyntaxReferences
            .Select(r => Symbols.RelativePath(r.SyntaxTree.FilePath, repoRoot))
            .Distinct()
            .OrderBy(f => f, StringComparer.Ordinal)
            .ToList();
        // Partial types: prefer the file named after the type, else the first path.
        var file = files.FirstOrDefault(f => Path.GetFileNameWithoutExtension(f) == t.Name) ?? files.First();

        var ctor = FlowBuilder.PrimaryConstructor(t);

        var properties = t.GetMembers().OfType<IPropertySymbol>()
            .Where(p => !p.IsStatic && p.Name != "EqualityContract" && !p.IsIndexer)
            .Where(p => !p.IsImplicitlyDeclared || t.IsRecord)
            .Select(p => new NamedType(p.Name, p.Type.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat)))
            .ToList();

        var flowIds = solutionIds ?? DeclaredIds(compilation).ToHashSet();
        var methods = t.GetMembers().OfType<IMethodSymbol>()
            .Where(m => m.MethodKind == MethodKind.Ordinary && !m.IsImplicitlyDeclared)
            .Select(m => BuildMethod(m, compilation, repoRoot, flowIds, implementations, handlers, diagnostics))
            .ToList();

        var references = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var r in t.DeclaringSyntaxReferences)
        {
            var node = r.GetSyntax();
            var model = compilation.GetSemanticModel(r.SyntaxTree);
            // The base list (": Base, IFoo") is inheritance, captured by baseType/interfaces, not a "use";
            // but type arguments inside it (": IRequest<UserDto>") are real uses.
            var names = node.DescendantNodes(d => d is not BaseListSyntax).OfType<SimpleNameSyntax>()
                .Concat(node.ChildNodes().OfType<BaseListSyntax>()
                    .SelectMany(b => b.DescendantNodes().OfType<TypeArgumentListSyntax>())
                    .SelectMany(a => a.Arguments)
                    .SelectMany(a => a.DescendantNodesAndSelf().OfType<SimpleNameSyntax>()));
            foreach (var n in names)
            {
                var type = model.GetSymbolInfo(n).Symbol switch
                {
                    INamedTypeSymbol nt => nt,
                    ILocalSymbol l => l.Type,
                    IFieldSymbol fs => fs.Type,
                    IPropertySymbol ps => ps.Type,
                    IParameterSymbol pa => pa.Type,
                    IMethodSymbol { MethodKind: MethodKind.Constructor } c => c.ContainingType,
                    _ => null,
                };
                foreach (var refId in TypeIds(type))
                    if (refId != id && (solutionIds is null || solutionIds.Contains(refId))) references.Add(refId);
            }
        }

        return new TypeFact(
            Id: id,
            Name: t.MetadataName,
            Namespace: t.ContainingNamespace is { IsGlobalNamespace: false } ns ? ns.ToDisplayString() : "",
            Project: project.Name,
            File: file,
            Kind: t.TypeKind switch
            {
                TypeKind.Interface => "interface",
                TypeKind.Enum => "enum",
                _ when t.IsRecord => "record",
                TypeKind.Struct => "struct",
                _ => "class",
            },
            BaseType: t.BaseType is { SpecialType: SpecialType.None } b && t.TypeKind == TypeKind.Class
                ? Symbols.Id(b) : null,
            // Records implicitly implement IEquatable<Self>; that is not a design choice.
            Interfaces: t.Interfaces.Select(Symbols.Id).Where(i => !(t.IsRecord && i == "System.IEquatable`1")).ToList(),
            Attributes: t.GetAttributes().Select(AttributeName).OfType<string>().ToList(),
            // A record primary constructor carries data, not injected services.
            ConstructorDependencies: t.IsRecord ? [] : ctor?.Parameters.Select(p => Symbols.Id(p.Type)).ToList() ?? [],
            ConstructorFlow: ctor is null ? null : FlowBuilder.Guarded(ctor,
                () => FlowBuilder.ConstructorFlow(t, compilation, repoRoot, flowIds, implementations, handlers), diagnostics),
            Methods: methods,
            Properties: properties,
            References: references.ToList(),
            IsAbstract: t.IsAbstract && t.TypeKind == TypeKind.Class,
            IsStatic: t.IsStatic);
    }

    /// <summary>Named types inside a type, including generic arguments and array elements.</summary>
    private static IEnumerable<string> TypeIds(ITypeSymbol? type)
    {
        switch (type)
        {
            case INamedTypeSymbol nt:
                yield return Symbols.Id(nt);
                foreach (var a in nt.TypeArguments)
                foreach (var x in TypeIds(a)) yield return x;
                break;
            case IArrayTypeSymbol at:
                foreach (var x in TypeIds(at.ElementType)) yield return x;
                break;
        }
    }

    internal static string? AttributeName(AttributeData a)
    {
        var name = a.AttributeClass?.Name;
        if (name is null) return null;
        return name.EndsWith("Attribute") ? name[..^"Attribute".Length] : name;
    }

    private static MethodFact BuildMethod(IMethodSymbol m, Compilation compilation, string repoRoot, ISet<string> solutionIds,
        ImplementationTable implementations, HandlerTable handlers, ICollection<string> diagnostics)
    {
        var returnsTask = m.ReturnType is INamedTypeSymbol { Name: "Task" or "ValueTask" } rt
                          && rt.ContainingNamespace.ToDisplayString() == "System.Threading.Tasks";
        return new MethodFact(
            Name: m.Name,
            Signature: Symbols.Signature(m),
            ReturnType: m.ReturnType.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat),
            Parameters: m.Parameters
                .Select(p => new NamedType(p.Name, p.Type.ToDisplayString(SymbolDisplayFormat.MinimallyQualifiedFormat)))
                .ToList(),
            IsAsync: m.IsAsync || returnsTask,
            Accessibility: m.DeclaredAccessibility switch
            {
                Accessibility.Public => "public",
                Accessibility.Internal => "internal",
                Accessibility.Private => "private",
                _ => "protected",
            },
            Attributes: m.GetAttributes().Select(AttributeName).OfType<string>().ToList(),
            BodyKind: BodyKind(m),
            Flow: FlowBuilder.Guarded(m, () => FlowBuilder.Build(m, compilation, repoRoot, solutionIds, implementations, handlers), diagnostics));
    }

    private static string BodyKind(IMethodSymbol m)
    {
        if (m.IsAbstract || m.IsExtern) return "none";
        var decl = m.DeclaringSyntaxReferences
            .Select(r => r.GetSyntax())
            .OfType<MethodDeclarationSyntax>()
            .FirstOrDefault(d => d.Body is not null || d.ExpressionBody is not null);
        if (decl is null) return "none";

        ExpressionSyntax? thrown = decl.ExpressionBody?.Expression is ThrowExpressionSyntax te
            ? te.Expression
            : decl.Body is { Statements: [ThrowStatementSyntax ts] } ? ts.Expression : null;
        return thrown is ObjectCreationExpressionSyntax { Type: var type } && type.ToString().EndsWith("NotImplementedException")
            ? "notImplemented"
            : "implemented";
    }
}
