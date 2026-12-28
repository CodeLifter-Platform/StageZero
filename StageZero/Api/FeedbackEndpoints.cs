using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using StageZero.Services.Feedback;

namespace StageZero.Api;

/// <summary>
/// Help &amp; Feedback for the web app: known issues, and one report at a time, forwarded to
/// codelifter.net by <see cref="FeedbackRelay"/>. Signed-in operators only. A refusal is a problem
/// whose <c>reason</c> tells the page what to do with the report: <c>invalid</c> (400),
/// <c>unauthorized</c> or <c>closed</c> (502, so neither is mistaken for the operator's own session
/// ending), or <c>unavailable</c> (503, with <c>Retry-After</c> when the site named one): keep it
/// and try again.
/// </summary>
public static class FeedbackEndpoints
{
    private const int MaxTitle = 200;
    private const int MaxBody = 8000;
    private const int MaxShortField = 120;
    private const int MaxRequestBytes = 64 * 1024;

    public static void MapFeedbackEndpoints(this IEndpointRouteBuilder api)
    {
        var feedback = api.MapGroup("/feedback").RequireAuthorization(Session.SignedInPolicy);

        feedback.MapGet("/known-issues", async (FeedbackRelay relay, CancellationToken cancellationToken) =>
            await relay.KnownIssuesAsync(cancellationToken) is { } items
                ? Results.Ok(new KnownIssuesView(items, relay.BoardUrl))
                // Never an empty list: a failed read is not "no known issues".
                : Refused("Couldn't check for known issues.", "unavailable", StatusCodes.Status502BadGateway));

        feedback.MapPost("/", async (SendRequest request, FeedbackRelay relay, HttpResponse response, CancellationToken cancellationToken) =>
        {
            if (Validate(request) is not { } report)
            {
                return Refused("The report was not accepted.", "invalid", StatusCodes.Status400BadRequest);
            }

            var result = await relay.SendAsync(report, cancellationToken);
            switch (result.Outcome)
            {
                case FeedbackOutcome.Sent:
                    return Results.Json(new SentView(result.ItemId, relay.BoardUrl), statusCode: StatusCodes.Status201Created);
                case FeedbackOutcome.Invalid:
                    return Refused("The report was not accepted.", "invalid", StatusCodes.Status400BadRequest);
                case FeedbackOutcome.Unauthorized:
                    return Refused("This build can't send reports.", "unauthorized", StatusCodes.Status502BadGateway);
                case FeedbackOutcome.Closed:
                    return Refused("Reports for StageZero are closed right now.", "closed", StatusCodes.Status502BadGateway);
                default:
                    if (result.RetryAfterSeconds is { } seconds)
                    {
                        response.Headers.RetryAfter = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
                    }

                    return Refused("codelifter.net can't be reached right now.", "unavailable", StatusCodes.Status503ServiceUnavailable);
            }
        }).WithMetadata(new RequestSizeLimitAttribute(MaxRequestBytes));
    }

    private static IResult Refused(string title, string reason, int status) =>
        Results.Problem(title: title, statusCode: status, extensions: new Dictionary<string, object?> { ["reason"] = reason });

    /// <summary>The site's own field limits, checked here so a report it would refuse never leaves (it
    /// measures <c>metadata</c>'s 4000 itself). Null: refused.</summary>
    internal static FeedbackReport? Validate(SendRequest request)
    {
        if (request.Kind is not ("bug" or "feature")) return null;

        var title = request.Title?.Trim() ?? string.Empty;
        var body = request.Body?.Trim() ?? string.Empty;
        var appVersion = request.AppVersion?.Trim() ?? string.Empty;
        var platform = request.Platform?.Trim() ?? string.Empty;
        var email = request.ReporterEmail?.Trim();
        if (title.Length is 0 or > MaxTitle || body.Length > MaxBody
            || appVersion.Length > MaxShortField || platform.Length > MaxShortField || email?.Length > MaxShortField)
        {
            return null;
        }

        if (request.Metadata is not { ValueKind: JsonValueKind.Object } metadata
            || !metadata.TryGetProperty("reportId", out var reportId) || reportId.ValueKind != JsonValueKind.String
            || !Guid.TryParseExact(reportId.GetString(), "D", out var id) || id.Version != 7)
        {
            return null;
        }

        return new FeedbackReport(request.Kind, title, body, appVersion, platform,
            string.IsNullOrEmpty(email) ? null : email, metadata.Clone());
    }

    // ── contracts ────────────────────────────────────────────────

    public sealed record KnownIssuesView(IReadOnlyList<KnownIssue> Items, string? BoardUrl);

    /// <param name="Id">The item on the board, when the site said.</param>
    public sealed record SentView(string? Id, string? Url);

    public sealed record SendRequest(
        string? Kind, string? Title, string? Body, string? AppVersion, string? Platform, string? ReporterEmail, JsonElement? Metadata);
}
