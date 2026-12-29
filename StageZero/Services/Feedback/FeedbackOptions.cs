using System.Reflection;
using StageZero.Services.CodeLifter;

namespace StageZero.Services.Feedback;

/// <summary>
/// Where Help &amp; Feedback reports go (Platform-Standards/process/feedback.md): the feedback API
/// on codelifter.net, under StageZero's app id and its own token.
/// </summary>
/// <param name="Token">Compiled in when the release image is built. Null: this build can read known issues, not send.</param>
/// <param name="Site">Null when codelifter.net is switched off (a blank <c>CodeLifter__SubscriptionsUrl</c>).</param>
/// <param name="AppId">The id the board is keyed by.</param>
public sealed record FeedbackOptions(string? Token, Uri? Site, string AppId)
{
    /// <summary>The assembly metadata key the build writes (StageZero.csproj).</summary>
    public const string TokenMetadataKey = "FeedbackToken";

    /// <summary>The public board, or null when the site is switched off.</summary>
    public string? BoardUrl => Site is null ? null : new Uri(Site, $"feedback/{Uri.EscapeDataString(AppId)}").ToString();

    public static FeedbackOptions FromBuild(CodeLifterSubscriptionsOptions site) => new(
        UsableToken(typeof(FeedbackOptions).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => a.Key == TokenMetadataKey)?.Value),
        site.SiteUrl,
        site.AppId);

    /// <summary>Null for a blank value or an unexpanded <c>$(…)</c> build property.</summary>
    public static string? UsableToken(string? value)
    {
        var token = value?.Trim();
        return string.IsNullOrEmpty(token) || token.StartsWith("$(", StringComparison.Ordinal) ? null : token;
    }
}
