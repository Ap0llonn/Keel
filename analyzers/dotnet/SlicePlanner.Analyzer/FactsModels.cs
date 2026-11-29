namespace SlicePlanner.Analyzer;

// Mirrors packages/core/src/facts/schema.ts field-for-field (serialized camelCase).
// String-typed enums carry the exact TypeScript literal values.

public sealed record NamedType(string Name, string Type);

public sealed record MethodFact(
    string Name,
    string ReturnType,
    IReadOnlyList<NamedType> Parameters,
    bool IsAsync,
    string Accessibility,   // public | internal | protected | private
    IReadOnlyList<string> Attributes,
    string BodyKind);       // notImplemented | implemented | none

public sealed record TypeFact(
    string Id,
    string Name,
    string Namespace,
    string Project,
    string File,
    string Kind,            // class | interface | record | struct | enum
    string? BaseType,
    IReadOnlyList<string> Interfaces,
    IReadOnlyList<string> Attributes,
    IReadOnlyList<string> ConstructorDependencies,
    IReadOnlyList<MethodFact> Methods,
    IReadOnlyList<NamedType> Properties,
    IReadOnlyList<string> References,
    bool IsAbstract,
    bool IsStatic);

public sealed record ProjectFact(string Name, string Path, IReadOnlyList<string> References);

public sealed record RegistrationFact(string Service, string Implementation, string Lifetime, string File, int Line);

public sealed record EndpointFact(
    string Kind,            // controller | minimal
    string? TypeId,
    string? Method,
    string HttpMethod,
    string Route,
    string File,
    int Line);

public sealed record FactsDocument(
    int SchemaVersion,
    string Language,
    string SolutionPath,
    IReadOnlyList<ProjectFact> Projects,
    IReadOnlyList<TypeFact> Types,
    IReadOnlyList<RegistrationFact> Registrations,
    IReadOnlyList<EndpointFact> Endpoints,
    IReadOnlyList<string> Diagnostics);
