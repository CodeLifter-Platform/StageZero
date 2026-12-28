using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using StageZero.Services.CodeLifter;

namespace StageZero.Services.Feedback;

/// <summary>One report exactly as the site's contract takes it. Nothing else is forwarded.</summary>
public sealed record FeedbackReport(
    string Kind,
    string Title,
    string Body,
    string AppVersion,
    string Platform,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ReporterEmail,
    JsonElement Metadata);

public enum FeedbackOutcome
{
    Sent,

    /// <summary>No network, a timeout, 408, 429, 5xx or a status the contract doesn't list: the page keeps the report and retries.</summary>
    Unavailable,

    /// <summary>No token in this build, the site switched off, or the site answered 401. Not retried.</summary>
    Unauthorized,

    /// <summary>The site answered 403: intake is closed. Not retried.</summary>
    Closed,

    /// <summary>The site did not accept the report as written: a bug in the mapping. Not retried.</summary>
    Invalid,
}

public sealed record FeedbackSendResult(FeedbackOutcome Outcome, string? ItemId = null, int? RetryAfterSeconds = null);

public sealed record KnownIssue(string Id, string Title, string? Status, int Votes, string Url);

/// <summary>
/// The two calls StageZero makes to codelifter.net's feedback API for the signed-in operator. A
/// token in a page is a token anyone who loads the page has, so the page posts here and this adds
/// it. It adds nothing else: no account, no hostname, nothing about this install.
/// </summary>
public sealed class FeedbackRelay(IHttpClientFactory clients, FeedbackOptions options, TimeProvider time, ILogger<FeedbackRelay> logger)
{
    public const string HttpClientName = "codelifter-feedback";

    /// <summary>The longest <c>Retry-After</c> that is honoured (the platform contract).</summary>
    public static readonly TimeSpan MaxRetryAfter = TimeSpan.FromDays(30);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public string? BoardUrl => options.BoardUrl;

    public async Task<FeedbackSendResult> SendAsync(FeedbackReport report, CancellationToken cancellationToken)
    {
        if (options.Token is null || options.Site is null) return new(FeedbackOutcome.Unauthorized);

        try
        {
            using var client = CreateClient();
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(options.Site, "api/feedback"));
            request.Content = new StringContent(JsonSerializer.Serialize(report, Json), Encoding.UTF8, "application/json");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.Token);
            using var response = await client.SendAsync(request, cancellationToken);

            var status = (int)response.StatusCode;
            switch (status)
            {
                case >= 200 and < 300:
                    return new(FeedbackOutcome.Sent, await ItemIdAsync(response, cancellationToken));
                case 401:
                    logger.LogWarning("codelifter.net refused this build's feedback token (401); reports can't be sent");
                    return new(FeedbackOutcome.Unauthorized);
                case 403:
                    return new(FeedbackOutcome.Closed);
                case 400 or 404 or 413 or 422:
                    // The status and the id are enough to find it; the answer may quote the report.
                    logger.LogError("codelifter.net did not accept feedback report {ReportId}: HTTP {Status}",
                        report.Metadata.GetProperty("reportId").GetString(), status);
                    return new(FeedbackOutcome.Invalid);
                default:
                    return new(FeedbackOutcome.Unavailable, RetryAfterSeconds: RetryAfter(response, time.GetUtcNow()));
            }
        }
        catch (Exception ex) when (IsUnreachable(ex, cancellationToken))
        {
            return new(FeedbackOutcome.Unavailable);
        }
    }

    /// <summary>StageZero's open bugs, most-voted first. Null means the read failed, which is not "none".</summary>
    public async Task<IReadOnlyList<KnownIssue>?> KnownIssuesAsync(CancellationToken cancellationToken)
    {
        if (options.Site is null) return null;

        try
        {
            using var client = CreateClient();
            using var response = await client.GetAsync(
                new Uri(options.Site, $"api/feedback?app={Uri.EscapeDataString(options.AppId)}&kind=bug&open=true&sort=votes&limit=5"),
                cancellationToken);
            if (!response.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            if (doc.RootElement.ValueKind != JsonValueKind.Object
                || !doc.RootElement.TryGetProperty("items", out var items)
                || items.ValueKind != JsonValueKind.Array)
            {
                return null;
            }

            var found = new List<KnownIssue>();
            foreach (var item in items.EnumerateArray())
            {
                if (Text(item, "id") is not { } id || Text(item, "title") is not { Length: > 0 } title) continue;
                var votes = item.TryGetProperty("votes", out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) ? n : 0;
                found.Add(new KnownIssue(id, title, PublicStatus(Text(item, "status")), votes, options.BoardUrl!));
            }

            return found;
        }
        catch (Exception ex) when (ex is JsonException || IsUnreachable(ex, cancellationToken))
        {
            return null;
        }
    }

    private HttpClient CreateClient()
    {
        var client = clients.CreateClient(HttpClientName);
        client.DefaultRequestHeaders.UserAgent.Add(
            new ProductInfoHeaderValue("StageZero", CodeLifterSubscriptions.AppVersion() ?? "0.0.0"));
        return client;
    }

    private static bool IsUnreachable(Exception ex, CancellationToken cancellationToken) =>
        ex is HttpRequestException or IOException
        || (ex is OperationCanceledException && !cancellationToken.IsCancellationRequested);

    /// <summary>A status is public only once it has moved past open.</summary>
    private static string? PublicStatus(string? status) => status switch
    {
        "triaged" => "Triaged",
        "planned" => "Planned",
        "in_progress" => "In progress",
        _ => null,
    };

    /// <summary>A string, or a number as text (the contract reads item ids both ways).</summary>
    private static string? Text(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var value)
            ? value.ValueKind switch
            {
                JsonValueKind.String => value.GetString(),
                JsonValueKind.Number => value.GetRawText(),
                _ => null,
            }
            : null;

    private static async Task<string?> ItemIdAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        // Accepted all the same when the answer can't be read: the report id is what the person quotes.
        try
        {
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("item", out var item)
                ? Text(item, "id")
                : null;
        }
        catch (Exception ex) when (ex is JsonException || IsUnreachable(ex, cancellationToken))
        {
            return null;
        }
    }

    /// <summary>The header's wait, as seconds or a date, when it is positive and at most 30 days.</summary>
    internal static int? RetryAfter(HttpResponseMessage response, DateTimeOffset now)
    {
        TimeSpan? wait = response.Headers.RetryAfter switch
        {
            { Delta: { } delta } => delta,
            { Date: { } date } => date - now,
            _ => null,
        };
        return wait is { } w && w > TimeSpan.Zero && w <= MaxRetryAfter ? (int)Math.Ceiling(w.TotalSeconds) : null;
    }
}
