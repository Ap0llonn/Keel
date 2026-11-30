using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Keel.Analyzer;

/// <summary>
/// Turns a method body into a flow: one call step per solution call (innermost first), runs of other
/// statements merged into code steps. Calls are bound by Roslyn only; anything unbound is code.
/// </summary>
public static class FlowBuilder
{
    private const int MaxSpanLines = 200;

    /// <summary>The method's flow, or null when it has no body (abstract, extern, interface, partial definition).</summary>
    public static FlowFact? Build(IMethodSymbol m, Compilation c, string repoRoot, ISet<string> solutionIds)
    {
        var method = m.PartialImplementationPart ?? m;
        var decl = method.DeclaringSyntaxReferences
            .Select(r => r.GetSyntax())
            .OfType<BaseMethodDeclarationSyntax>()
            .FirstOrDefault(d => d.Body is not null || d.ExpressionBody is not null);
        if (decl is null) return null;

        // An expression body is one pseudo-statement.
        IReadOnlyList<SyntaxNode> statements = decl.Body is { } body
            ? body.Statements
            : [decl.ExpressionBody!.Expression];

        var walker = new Walker(c.GetSemanticModel(decl.SyntaxTree), Symbols.RelativePath(decl.SyntaxTree.FilePath, repoRoot), solutionIds);
        foreach (var statement in statements) walker.Add(statement);
        walker.FlushCode();
        return new FlowFact(walker.Spans, walker.Steps);
    }

    private sealed class Walker(SemanticModel model, string file, ISet<string> solutionIds)
    {
        public List<SpanFact> Spans { get; } = [];
        public List<StepFact> Steps { get; } = [];
        private readonly List<SyntaxNode> _code = [];

        public void Add(SyntaxNode statement)
        {
            if (IsNotImplemented(statement))
            {
                FlushCode();
                Steps.Add(Code(AddSpan([statement]), notImplemented: true));
                return;
            }

            var calls = new List<(IMethodSymbol Target, bool Awaited)>();
            CollectCalls(statement, calls);
            if (calls.Count == 0)
            {
                _code.Add(statement);
                return;
            }

            FlushCode();
            var span = AddSpan([statement]);
            foreach (var (target, awaited) in calls)
                Steps.Add(new StepFact(
                    Kind: "call",
                    Target: new TargetFact(Symbols.Id(target.ContainingType), Symbols.Signature(target)),
                    Implementations: [],
                    Awaited: awaited,
                    Span: span,
                    Context: [],
                    NotImplemented: false));
        }

        public void FlushCode()
        {
            if (_code.Count == 0) return;
            Steps.Add(Code(AddSpan(_code), notImplemented: false));
            _code.Clear();
        }

        private static StepFact Code(int span, bool notImplemented) =>
            new("code", null, [], false, span, [], notImplemented);

        /// <summary>Post-order walk: receiver and arguments are evaluated before the invocation itself.</summary>
        private void CollectCalls(SyntaxNode node, List<(IMethodSymbol, bool)> calls)
        {
            foreach (var child in node.ChildNodes()) CollectCalls(child, calls);
            if (node is InvocationExpressionSyntax invocation && SolutionTarget(invocation) is { } target)
                calls.Add((target, IsAwaited(invocation)));
        }

        private IMethodSymbol? SolutionTarget(InvocationExpressionSyntax invocation)
        {
            if (model.GetSymbolInfo(invocation).Symbol is not IMethodSymbol bound) return null;
            var target = bound.ReducedFrom ?? bound.OriginalDefinition;
            return target.MethodKind == MethodKind.Ordinary && solutionIds.Contains(Symbols.Id(target.ContainingType))
                ? target
                : null;
        }

        private static bool IsAwaited(ExpressionSyntax expression)
        {
            var parent = expression.Parent;
            while (parent is ParenthesizedExpressionSyntax) parent = parent.Parent;
            return parent switch
            {
                AwaitExpressionSyntax => true,
                // await x.FooAsync().ConfigureAwait(false)
                MemberAccessExpressionSyntax { Name.Identifier.Text: "ConfigureAwait", Parent: InvocationExpressionSyntax configure } =>
                    IsAwaited(configure),
                _ => false,
            };
        }

        private bool IsNotImplemented(SyntaxNode statement)
        {
            var thrown = statement switch
            {
                ThrowStatementSyntax ts => ts.Expression,
                ThrowExpressionSyntax te => te.Expression,
                _ => null,
            };
            return thrown is not null
                   && model.GetTypeInfo(thrown).Type is { } type
                   && type.ToDisplayString() == "System.NotImplementedException";
        }

        /// <summary>Adds a span covering <paramref name="nodes"/> (consecutive statements) and returns its index.</summary>
        private int AddSpan(IReadOnlyList<SyntaxNode> nodes)
        {
            var tree = nodes[0].SyntaxTree;
            var source = tree.GetText();
            var start = nodes[0].SpanStart;
            var end = nodes[^1].Span.End;
            var startLine = source.Lines.GetLinePosition(start);
            var endLine = source.Lines.GetLinePosition(end);

            // Text as written, with continuation lines dedented by the first statement's column.
            var lines = source.ToString(Microsoft.CodeAnalysis.Text.TextSpan.FromBounds(start, end))
                .Split('\n')
                .Select(l => l.TrimEnd('\r'))
                .Select((l, i) => i == 0 ? l : Dedent(l, startLine.Character))
                .ToList();
            if (lines.Count > MaxSpanLines) lines = [.. lines.Take(MaxSpanLines), "…"];

            Spans.Add(new SpanFact(file, startLine.Line + 1, endLine.Line + 1, string.Join("\n", lines)));
            return Spans.Count - 1;
        }

        private static string Dedent(string line, int column)
        {
            var n = 0;
            while (n < column && n < line.Length && char.IsWhiteSpace(line[n])) n++;
            return line[n..];
        }
    }
}
