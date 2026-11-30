using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace Keel.Analyzer;

/// <summary>
/// Turns a method body into a flow: one call step per solution call (innermost first), runs of other
/// statements merged into code steps. Each step carries the blocks, lambdas and conditionals it sits in
/// (outermost first). Calls are bound by Roslyn only; anything unbound is code.
/// </summary>
public static partial class FlowBuilder
{
    private const int MaxSpanLines = 200;
    private const int MaxLabelLength = 40;

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    /// <summary>
    /// The method's flow, or null when it has no body (abstract, extern, interface, partial definition).
    /// <paramref name="implementations"/> (from <see cref="Implementations.Collect"/>) fills the implementations of
    /// interface and virtual/abstract calls; without it they stay empty. <paramref name="handlers"/> (from
    /// <see cref="Handlers.Collect"/>) turns MediatR <c>Send</c>/<c>Publish</c> into calls to the handler's <c>Handle</c>.
    /// </summary>
    public static FlowFact? Build(IMethodSymbol m, Compilation c, string repoRoot, ISet<string> solutionIds,
        ImplementationTable? implementations = null, HandlerTable? handlers = null) =>
        Declaration(m) is { } decl ? Walk(decl, c, repoRoot, solutionIds, implementations, handlers) : null;

    /// <summary>
    /// The flow of the type's primary public constructor (the one <c>constructorDependencies</c> lists), or null when
    /// it only assigns fields/properties from parameters, when there is none, and for records.
    /// </summary>
    public static FlowFact? ConstructorFlow(INamedTypeSymbol t, Compilation c, string repoRoot, ISet<string> solutionIds,
        ImplementationTable? implementations = null, HandlerTable? handlers = null)
    {
        if (t.IsRecord || PrimaryConstructor(t) is not { } ctor || Declaration(ctor) is not { } decl) return null;
        var statements = decl.Body is { } body ? body.Statements.Cast<SyntaxNode>() : [decl.ExpressionBody!.Expression];
        if (statements.All(s => IsParameterAssignment(s, c.GetSemanticModel(decl.SyntaxTree)))) return null;
        return Walk(decl, c, repoRoot, solutionIds, implementations, handlers);
    }

    /// <summary>
    /// Runs <paramref name="build"/> for <paramref name="m"/>; when it throws, records a warning and returns null:
    /// one odd body must not kill the analysis.
    /// </summary>
    public static FlowFact? Guarded(IMethodSymbol m, Func<FlowFact?> build, ICollection<string> diagnostics)
    {
        try
        {
            return build();
        }
        catch (Exception e)
        {
            diagnostics.Add($"Warning: no flow for {Symbols.Id(m.ContainingType)}.{Symbols.Signature(m)}: {e.Message}");
            return null;
        }
    }

    /// <summary>The public, explicitly declared instance constructor with the most parameters.</summary>
    internal static IMethodSymbol? PrimaryConstructor(INamedTypeSymbol t) =>
        t.InstanceConstructors
            .Where(c => c.DeclaredAccessibility == Accessibility.Public && !c.IsImplicitlyDeclared)
            .OrderByDescending(c => c.Parameters.Length)
            .FirstOrDefault();

    private static BaseMethodDeclarationSyntax? Declaration(IMethodSymbol m) =>
        (m.PartialImplementationPart ?? m).DeclaringSyntaxReferences
            .Select(r => r.GetSyntax())
            .OfType<BaseMethodDeclarationSyntax>()
            .FirstOrDefault(d => d.Body is not null || d.ExpressionBody is not null);

    private static FlowFact Walk(BaseMethodDeclarationSyntax decl, Compilation c, string repoRoot, ISet<string> solutionIds,
        ImplementationTable? implementations, HandlerTable? handlers)
    {
        var walker = new Walker(
            c.GetSemanticModel(decl.SyntaxTree), Symbols.RelativePath(decl.SyntaxTree.FilePath, repoRoot), solutionIds,
            implementations ?? ImplementationTable.Empty, handlers ?? HandlerTable.Empty);
        // An expression body is one pseudo-statement.
        walker.Add((SyntaxNode?)decl.Body ?? decl.ExpressionBody!);
        walker.FlushCode();
        return new FlowFact(walker.Spans, walker.Steps);
    }

    /// <summary>
    /// <c>x = param;</c>, <c>this.x = param;</c> or <c>x = param ?? throw ...;</c> where x is a field or property of
    /// the type, or a guard <c>ArgumentNullException.ThrowIfNull(param);</c>.
    /// </summary>
    private static bool IsParameterAssignment(SyntaxNode node, SemanticModel model)
    {
        if (node is ExpressionStatementSyntax statement) node = statement.Expression;
        if (node is InvocationExpressionSyntax guard)
            return model.GetSymbolInfo(guard).Symbol is IMethodSymbol { Name: "ThrowIfNull" } method
                   && method.ContainingType.ToDisplayString() == "System.ArgumentNullException"
                   && guard.ArgumentList.Arguments.Count == 1
                   && IsParameter(guard.ArgumentList.Arguments[0].Expression, model);
        if (node is not AssignmentExpressionSyntax assignment) return false;
        var right = assignment.Right is BinaryExpressionSyntax { Right: ThrowExpressionSyntax } coalesce
                    && coalesce.IsKind(SyntaxKind.CoalesceExpression)
            ? coalesce.Left
            : assignment.Right;
        return assignment.IsKind(SyntaxKind.SimpleAssignmentExpression)
               && assignment.Left is IdentifierNameSyntax or MemberAccessExpressionSyntax { Expression: ThisExpressionSyntax }
               && model.GetSymbolInfo(assignment.Left).Symbol is IFieldSymbol or IPropertySymbol
               && IsParameter(right, model);
    }

    private static bool IsParameter(ExpressionSyntax expression, SemanticModel model) =>
        expression is IdentifierNameSyntax && model.GetSymbolInfo(expression).Symbol is IParameterSymbol;

    private sealed class Walker(
        SemanticModel model, string file, ISet<string> solutionIds,
        ImplementationTable implementations, HandlerTable handlers)
    {
        private static readonly HashSet<string> Mediators = ["MediatR.IMediator", "MediatR.ISender", "MediatR.IPublisher"];

        public List<SpanFact> Spans { get; } = [];
        public List<StepFact> Steps { get; } = [];
        private readonly List<SyntaxNode> _code = [];      // consecutive leaf statements, all in the current context
        private readonly List<TagFact> _context = [];      // outermost first

        /// <summary>Adds a statement (or an expression body): block-bearing statements are walked with their tags.</summary>
        public void Add(SyntaxNode node)
        {
            switch (node)
            {
                case BlockSyntax block:
                    // Code runs never cross a brace (bare blocks, lock, fixed, checked, unsafe have no tag).
                    FlushCode();
                    foreach (var statement in block.Statements) Add(statement);
                    FlushCode();
                    break;
                case LabeledStatementSyntax labeled:
                    Add(labeled.Statement);
                    break;
                case IfStatementSyntax s:
                    Header(s.SpanStart, s.CloseParenToken.Span.End, s.Condition);
                    Nested(s, s.Statement);
                    if (s.Else is { } e) Nested(e, e.Statement);
                    break;
                case CommonForEachStatementSyntax s:
                    Header(s.SpanStart, s.CloseParenToken.Span.End, s.Expression);
                    Nested(s, s.Statement);
                    break;
                case ForStatementSyntax s:
                    Header(s.SpanStart, s.CloseParenToken.Span.End,
                        [s.Declaration, .. s.Initializers, s.Condition, .. s.Incrementors]);
                    Nested(s, s.Statement);
                    break;
                case WhileStatementSyntax s:
                    Header(s.SpanStart, s.CloseParenToken.Span.End, s.Condition);
                    Nested(s, s.Statement);
                    break;
                case DoStatementSyntax s:
                    // The condition runs after the body: its calls follow the block.
                    Nested(s, s.Statement);
                    Header(s.WhileKeyword.SpanStart, s.SemicolonToken.Span.End, s.Condition);
                    break;
                case UsingStatementSyntax s:
                    Header(s.SpanStart, s.CloseParenToken.Span.End, s.Declaration, s.Expression);
                    Nested(s, s.Statement);
                    break;
                case LockStatementSyntax s:
                    // Not a branch: no tag.
                    Header(s.SpanStart, s.CloseParenToken.Span.End, s.Expression);
                    Add(s.Statement);
                    break;
                case FixedStatementSyntax s:
                    Header(s.SpanStart, s.CloseParenToken.Span.End, s.Declaration);
                    Add(s.Statement);
                    break;
                case CheckedStatementSyntax s:
                    Add(s.Block);
                    break;
                case UnsafeStatementSyntax s:
                    Add(s.Block);
                    break;
                case SwitchStatementSyntax s:
                    // `switch (a, b)` has no parentheses of its own: the tuple's are part of the expression.
                    var headerEnd = s.CloseParenToken.IsKind(SyntaxKind.None) ? s.Expression.Span.End : s.CloseParenToken.Span.End;
                    Header(s.SpanStart, headerEnd, s.Expression);
                    foreach (var section in s.Sections)
                    {
                        foreach (var label in section.Labels.OfType<CasePatternSwitchLabelSyntax>())
                            Header(label.SpanStart, label.Span.End, label.WhenClause);
                        Push(Tag("switch", CaseLabel(section)));
                        foreach (var statement in section.Statements) Add(statement);
                        Pop();
                    }
                    break;
                case TryStatementSyntax s:
                    Nested(s, s.Block);
                    foreach (var clause in s.Catches)
                    {
                        if (clause.Filter is { } filter)
                            Header(clause.SpanStart, filter.CloseParenToken.Span.End, filter.FilterExpression);
                        Nested(clause, clause.Block);
                    }
                    if (s.Finally is { } fin) Nested(fin, fin.Block);
                    break;
                case LocalFunctionStatementSyntax { Body: null, ExpressionBody: null } s:
                    // extern: a declaration only.
                    Leaf(s);
                    break;
                case LocalFunctionStatementSyntax s:
                    // Steps sit where the local function is declared; calls to it are code.
                    Nested(s, (SyntaxNode?)s.Body ?? s.ExpressionBody!);
                    break;
                case ArrowExpressionClauseSyntax arrow:
                    Leaf(arrow.Expression);
                    break;
                default:
                    Leaf(node);
                    break;
            }
        }

        public void FlushCode()
        {
            if (_code.Count == 0) return;
            Steps.Add(Code(AddSpan(_code[0].SpanStart, _code[^1].Span.End), notImplemented: false));
            _code.Clear();
        }

        private void Push(TagFact tag)
        {
            FlushCode();
            _context.Add(tag);
        }

        private void Pop()
        {
            FlushCode();
            _context.RemoveAt(_context.Count - 1);
        }

        private void Nested(SyntaxNode parent, SyntaxNode body)
        {
            Push(ChildTag(parent, body)!);
            Add(body);
            Pop();
        }

        /// <summary>Calls in a block header sit before the block, in the enclosing context, spanning the header only.</summary>
        private void Header(int start, int end, params SyntaxNode?[] parts)
        {
            var calls = new List<Call>();
            foreach (var part in parts)
                if (part is not null) CollectCalls(part, [.. _context], calls);
            if (calls.Count == 0) return;
            FlushCode();
            EmitCalls(calls, AddSpan(start, end));
        }

        private void Leaf(SyntaxNode statement)
        {
            if (IsNotImplemented(statement))
            {
                FlushCode();
                Steps.Add(Code(AddSpan(statement.SpanStart, statement.Span.End), notImplemented: true));
                return;
            }

            var calls = new List<Call>();
            CollectCalls(statement, [.. _context], calls);
            if (calls.Count == 0)
            {
                _code.Add(statement);
                return;
            }

            FlushCode();
            EmitCalls(calls, AddSpan(statement.SpanStart, statement.Span.End));
        }

        private void EmitCalls(List<Call> calls, int span)
        {
            foreach (var call in calls)
                Steps.Add(call.Handlers is { } dispatched
                    ? new StepFact(
                        Kind: "call",
                        Target: dispatched[0],
                        Implementations: dispatched.Count > 1 ? dispatched : [],
                        Awaited: call.Awaited,
                        Span: span,
                        Context: call.Context,
                        NotImplemented: false,
                        Dispatched: true)
                    : new StepFact(
                        Kind: "call",
                        Target: new TargetFact(Symbols.Id(call.Target.ContainingType), Symbols.Signature(call.Target)),
                        Implementations: implementations.For(call.Bound, call.Receiver),
                        Awaited: call.Awaited,
                        Span: span,
                        Context: call.Context,
                        NotImplemented: false));
        }

        private StepFact Code(int span, bool notImplemented) =>
            new("code", null, [], false, span, [.. _context], notImplemented);

        /// <summary>
        /// <paramref name="Target"/> is the original definition; <paramref name="Bound"/> keeps closed generic types;
        /// <paramref name="Receiver"/> is the static type of the object called on (null for <c>base.</c> calls).
        /// <paramref name="Handlers"/> is set (non-empty) for a MediatR dispatch: the step targets the handlers instead.
        /// </summary>
        private sealed record Call(
            IMethodSymbol Target, IMethodSymbol Bound, ITypeSymbol? Receiver, bool Awaited, IReadOnlyList<TagFact> Context,
            IReadOnlyList<TargetFact>? Handlers = null);

        /// <summary>
        /// Post-order walk: receiver and arguments are evaluated before the invocation itself. <paramref name="tags"/>
        /// grows with the lambdas, conditional branches and nested blocks (inside lambdas) the walk enters.
        /// </summary>
        private void CollectCalls(SyntaxNode node, List<TagFact> tags, List<Call> calls)
        {
            foreach (var child in node.ChildNodes())
            {
                var tag = ChildTag(node, child);
                if (tag is not null) tags.Add(tag);
                CollectCalls(child, tags, calls);
                if (tag is not null) tags.RemoveAt(tags.Count - 1);
            }

            // Before the solution check: MediatR stubs declared in source are solution types, and the dispatch must win.
            if (node is InvocationExpressionSyntax dispatch && Dispatch(dispatch) is { } dispatchBound)
            {
                // No handler found: no step at all, so the statement stays code.
                if (Handlers(dispatch) is { Count: > 0 } found)
                    calls.Add(new Call(dispatchBound, dispatchBound, null, IsAwaited(dispatch), [.. tags], found));
            }
            else if (node is InvocationExpressionSyntax invocation && SolutionTarget(invocation) is var (target, bound))
                calls.Add(new Call(target, bound, Receiver(invocation.Expression), IsAwaited(invocation), [.. tags]));
            else if (node is ArgumentSyntax argument && MethodGroup(argument) is var (group, groupBound, callee))
                calls.Add(new Call(group, groupBound, Receiver(argument.Expression), false, [.. tags, Tag("lambda", "passed to " + callee)]));
        }

        /// <summary>Static type of the object a method is called on, from the callee expression; null for <c>base.X()</c>.</summary>
        private ITypeSymbol? Receiver(ExpressionSyntax callee) => callee switch
        {
            MemberAccessExpressionSyntax { Expression: BaseExpressionSyntax } => null,
            MemberAccessExpressionSyntax m => model.GetTypeInfo(m.Expression).Type,
            // x?.F()?.G() nests as CondAccess(x, CondAccess(.F(), .G())): the receiver of a binding is the
            // Expression of the nearest access whose WhenNotNull holds it, not of one whose Expression holds it.
            MemberBindingExpressionSyntax b => b.Ancestors().OfType<ConditionalAccessExpressionSyntax>()
                .FirstOrDefault(a => a.WhenNotNull.Span.Contains(b.Span)) is { } access
                ? model.GetTypeInfo(access.Expression).Type
                : null,
            SimpleNameSyntax s => model.GetEnclosingSymbol(s.SpanStart)?.ContainingType,   // implicit this
            _ => null,
        };

        /// <summary>A solution method passed as a method group (<c>orders.Select(ToDto)</c>) and the callee's name.</summary>
        private (IMethodSymbol Target, IMethodSymbol Bound, string Callee)? MethodGroup(ArgumentSyntax argument)
        {
            if (argument.Expression is not (SimpleNameSyntax or MemberAccessExpressionSyntax)) return null;
            var callee = argument.Parent?.Parent switch
            {
                InvocationExpressionSyntax inv when model.GetSymbolInfo(inv).Symbol is not null => inv.Expression switch
                {
                    MemberAccessExpressionSyntax m => m.Name.Identifier.Text,
                    MemberBindingExpressionSyntax b => b.Name.Identifier.Text,
                    SimpleNameSyntax n => n.Identifier.Text,
                    var other => other.ToString(),
                },
                BaseObjectCreationExpressionSyntax creation =>
                    creation is ObjectCreationExpressionSyntax o ? "new " + o.Type : "new",
                _ => null,   // includes nameof(...), which binds to no method
            };
            if (callee is null || model.GetSymbolInfo(argument.Expression).Symbol is not IMethodSymbol bound) return null;
            var target = bound.ReducedFrom ?? bound.OriginalDefinition;
            return IsSolutionMethod(target) ? (target, bound, callee) : null;
        }

        private bool IsSolutionMethod(IMethodSymbol target) =>
            target.MethodKind == MethodKind.Ordinary && !target.IsImplicitlyDeclared
            && solutionIds.Contains(Symbols.Id(target.ContainingType));

        /// <summary>The tag a child adds when it is the body of a block, lambda or conditional branch of its parent.</summary>
        private static TagFact? ChildTag(SyntaxNode parent, SyntaxNode child) => parent switch
        {
            IfStatementSyntax p when child == p.Statement => Tag("if", "if " + p.Condition),
            ElseClauseSyntax => Tag("else", "else"),
            ForEachStatementSyntax p when child == p.Statement => Tag("loop", $"foreach {p.Identifier.Text} in {p.Expression}"),
            ForEachVariableStatementSyntax p when child == p.Statement => Tag("loop", $"foreach {p.Variable} in {p.Expression}"),
            ForStatementSyntax p when child == p.Statement => Tag("loop", "for " + Between(p.OpenParenToken, p.CloseParenToken)),
            WhileStatementSyntax p when child == p.Statement => Tag("loop", "while " + p.Condition),
            DoStatementSyntax p when child == p.Statement => Tag("loop", "do while " + p.Condition),
            UsingStatementSyntax p when child == p.Statement => Tag("using", "using " + ((SyntaxNode?)p.Declaration ?? p.Expression)),
            SwitchSectionSyntax p when child is not SwitchLabelSyntax => Tag("switch", CaseLabel(p)),
            TryStatementSyntax p when child == p.Block => Tag("try", "try"),
            CatchClauseSyntax p when child == p.Block => Tag("catch", p.Declaration is { } d ? "catch " + d.Type : "catch"),
            FinallyClauseSyntax => Tag("finally", "finally"),
            LocalFunctionStatementSyntax p when child == p.Body || child == p.ExpressionBody =>
                Tag("local", "local function " + p.Identifier.Text),
            AnonymousFunctionExpressionSyntax p when child == p.Body => Tag("lambda", "in a lambda"),
            ConditionalExpressionSyntax p when child == p.WhenTrue => Tag("conditional", "when " + p.Condition),
            ConditionalExpressionSyntax p when child == p.WhenFalse => Tag("conditional", "unless " + p.Condition),
            ConditionalAccessExpressionSyntax p when child == p.WhenNotNull => Tag("conditional", $"if {p.Expression} not null"),
            BinaryExpressionSyntax p when p.IsKind(SyntaxKind.CoalesceExpression) && child == p.Right =>
                Tag("conditional", $"if {p.Left} is null"),
            AssignmentExpressionSyntax p when p.IsKind(SyntaxKind.CoalesceAssignmentExpression) && child == p.Right =>
                Tag("conditional", $"if {p.Left} is null"),
            SwitchExpressionArmSyntax p when child == p.Expression =>
                Tag("switch", "case " + p.Pattern + (p.WhenClause is { } w ? " " + w : "")),
            _ => null,
        };

        private static string CaseLabel(SwitchSectionSyntax section)
        {
            var parts = section.Labels.Select(label => label switch
            {
                CaseSwitchLabelSyntax c => c.Value.ToString(),
                CasePatternSwitchLabelSyntax p => p.Pattern + (p.WhenClause is { } w ? " " + w : ""),
                _ => "default",
            }).ToList();
            return parts is ["default"] ? "default" : "case " + string.Join(", ", parts);
        }

        private static string Between(SyntaxToken open, SyntaxToken close) =>
            open.SyntaxTree!.GetText().ToString(TextSpan.FromBounds(open.Span.End, close.SpanStart));

        /// <summary>A tag with its label on one line, trimmed to <see cref="MaxLabelLength"/> characters.</summary>
        private static TagFact Tag(string kind, string label)
        {
            label = Whitespace().Replace(label, " ").Trim();
            if (label.Length > MaxLabelLength) label = label[..(MaxLabelLength - 1)] + "…";
            return new TagFact(kind, label);
        }

        private (IMethodSymbol Target, IMethodSymbol Bound)? SolutionTarget(InvocationExpressionSyntax invocation)
        {
            if (model.GetSymbolInfo(invocation).Symbol is not IMethodSymbol bound) return null;
            var target = bound.ReducedFrom ?? bound.OriginalDefinition;
            return IsSolutionMethod(target) ? (target, bound) : null;
        }

        /// <summary>The bound method when <paramref name="invocation"/> is <c>Send</c>/<c>Publish</c> on a MediatR mediator interface.</summary>
        private IMethodSymbol? Dispatch(InvocationExpressionSyntax invocation) =>
            model.GetSymbolInfo(invocation).Symbol is IMethodSymbol { Name: "Send" or "Publish" } bound
            && Mediators.Contains(Symbols.Id(bound.ContainingType))
                ? bound
                : null;

        /// <summary>The handlers of the message: the static type of the first argument.</summary>
        private IReadOnlyList<TargetFact> Handlers(InvocationExpressionSyntax invocation) =>
            invocation.ArgumentList.Arguments.FirstOrDefault() is { } first && model.GetTypeInfo(first.Expression).Type is { } message
                ? handlers.For(message)
                : [];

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

        /// <summary>Adds a span covering source positions <paramref name="start"/>..<paramref name="end"/> and returns its index.</summary>
        private int AddSpan(int start, int end)
        {
            var source = model.SyntaxTree.GetText();
            var startLine = source.Lines.GetLinePosition(start);
            var endLine = source.Lines.GetLinePosition(end);

            // Text as written, with continuation lines dedented by the first statement's column.
            var lines = source.ToString(TextSpan.FromBounds(start, end))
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
