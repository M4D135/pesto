namespace Pesto.Engine;

/// <summary>Observed runtime availability; enabling an action does not claim Windows/AD qualification.</summary>
public interface IMutationAvailability
{
    /// <summary>A later successful directory read can warrant refreshing a previously unavailable writing runtime.</summary>
    bool CanRetryAvailability => false;
    bool IsAvailable { get; }
    string? UnavailableReason { get; }
}

/// <summary>Native prerequisites which the operator must be able to review before confirming the plan.</summary>
public interface IMutationPreparationDisclosure
{
    IReadOnlyList<string> PreparationNotes(string kind, string computer);
}
