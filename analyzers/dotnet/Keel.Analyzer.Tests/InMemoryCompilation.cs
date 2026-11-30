using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace Keel.Analyzer.Tests;

/// <summary>Compiles C# source strings in memory against the runtime's assemblies (no MSBuild).</summary>
public sealed class InMemoryCompilation
{
    public const string RepoRoot = "/repo";
    public const string FilePath = "/repo/Test.cs";

    private static readonly MetadataReference[] References =
        ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!)
        .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
        .Select(p => (MetadataReference)MetadataReference.CreateFromFile(p))
        .ToArray();

    public Compilation Compilation { get; }
    public ISet<string> SolutionIds { get; }

    public InMemoryCompilation(string source)
    {
        var tree = CSharpSyntaxTree.ParseText(source, path: FilePath);
        Compilation = CSharpCompilation.Create(
            "Test", [tree], References, new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        var errors = Compilation.GetDiagnostics().Where(d => d.Severity == DiagnosticSeverity.Error).ToList();
        if (errors.Count > 0) throw new InvalidOperationException(string.Join("\n", errors));
        SolutionIds = TypeExtractor.DeclaredIds(Compilation).ToHashSet();
    }

    public INamedTypeSymbol Type(string metadataName) =>
        Compilation.GetTypeByMetadataName(metadataName) ?? throw new InvalidOperationException(metadataName);

    public IMethodSymbol Method(string typeName, string methodName) =>
        Type(typeName).GetMembers(methodName).OfType<IMethodSymbol>().Single();

    public FlowFact? Flow(string typeName, string methodName) =>
        FlowBuilder.Build(Method(typeName, methodName), Compilation, RepoRoot, SolutionIds, Implementations, Handlers);

    public FlowFact? ConstructorFlow(string typeName) =>
        FlowBuilder.ConstructorFlow(Type(typeName), Compilation, RepoRoot, SolutionIds, Implementations, Handlers);

    private ImplementationTable Implementations => _implementations ??= Keel.Analyzer.Implementations.Collect([Compilation], SolutionIds);
    private ImplementationTable? _implementations;

    private HandlerTable Handlers => _handlers ??= Keel.Analyzer.Handlers.Collect([Compilation], SolutionIds);
    private HandlerTable? _handlers;
}
