using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using StageZero.Api;
using StageZero.Services.Feedback;
using StageZero.Tests.Infrastructure;

namespace StageZero.Tests.Api;

/// <summary>
/// Help &amp; Feedback and crash reports: the page posts here, and StageZero forwards to
/// codelifter.net with the build's token (Platform-Standards/process/feedback.md → The contract).
/// </summary>
[Collection(AppCollection.Name)]
public class FeedbackApiTests
{
    private const string SiteUrl = "https://codelifter.net/api/feedback";
    private const string Url = "/api/feedback";
    private const string Token = "clfb_test-token";
    private const string ReportId = "0193b6f2-7c1e-7a4d-9e21-5f0c3d8a1b44";

    private static StageZeroApp App(string? token = Token, string? site = "https://codelifter.net/") => new()
    {
        ConfigureServices = services => services.AddSingleton(
            new FeedbackOptions(token, site is null ? null : new Uri(site), "stagezero"))
    };

    private static object Report(string? title = "Crash: TypeError in HomePage", string? body = "calls", string? reportId = ReportId, string kind = "bug") => new
    {
        kind, title, body, appVersion = "0.0.20-pre", platform = "Web · macOS · Chrome 143",
        metadata = new { reportId, client = "web", screen = "other", importance = 0, repro = "Opening Home" },
    };

    private static async Task<string?> ReasonAsync(HttpResponseMessage response, HttpStatusCode expected)
    {
        Assert.Equal(expected, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("reason").GetString();
    }

    [Fact]
    public async Task A_report_is_forwarded_as_written_with_the_builds_token()
    {
        await using var app = App();
        app.Http.On(HttpMethod.Post, SiteUrl, _ => FakeHttp.Text("""{"ok":true,"item":{"id":42,"votes":0}}""", HttpStatusCode.Created));
        using var client = await app.SignedInClientAsync();

        var response = await client.PostJsonAsync(Url, Report());

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var answer = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain(Token, answer);
        var view = JsonSerializer.Deserialize<FeedbackEndpoints.SentView>(answer, TestApi.Json)!;
        Assert.Equal("42", view.Id);
        Assert.Equal("https://codelifter.net/feedback/stagezero", view.Url);

        var sent = Assert.Single(app.Http.Requests, r => r.Url.ToString() == SiteUrl);
        Assert.Equal($"Bearer {Token}", sent.Authorization);
        using var body = JsonDocument.Parse(sent.Body!);
        Assert.Equal(["appVersion", "body", "kind", "metadata", "platform", "title"],
            body.RootElement.EnumerateObject().Select(p => p.Name).Order());
        Assert.Equal(ReportId, body.RootElement.GetProperty("metadata").GetProperty("reportId").GetString());
        // Nothing about the install or its operator is added on the way out.
        Assert.DoesNotContain("owner@example.com", sent.Body);
    }

    [Theory]
    [InlineData(400, HttpStatusCode.BadRequest, "invalid")]
    [InlineData(404, HttpStatusCode.BadRequest, "invalid")]
    [InlineData(413, HttpStatusCode.BadRequest, "invalid")]
    [InlineData(422, HttpStatusCode.BadRequest, "invalid")]
    [InlineData(401, HttpStatusCode.BadGateway, "unauthorized")]
    [InlineData(403, HttpStatusCode.BadGateway, "closed")]
    [InlineData(408, HttpStatusCode.ServiceUnavailable, "unavailable")]
    [InlineData(500, HttpStatusCode.ServiceUnavailable, "unavailable")]
    [InlineData(418, HttpStatusCode.ServiceUnavailable, "unavailable")]
    public async Task Each_answer_from_the_site_has_its_reason(int site, HttpStatusCode expected, string reason)
    {
        await using var app = App();
        app.Http.On(HttpMethod.Post, SiteUrl, _ => FakeHttp.Text("{}", (HttpStatusCode)site));
        using var client = await app.SignedInClientAsync();

        Assert.Equal(reason, await ReasonAsync(await client.PostJsonAsync(Url, Report()), expected));
    }

    [Theory]
    [InlineData("120", "120")]
    [InlineData("0", null)]
    [InlineData("2592001", null)]
    public async Task A_wait_the_site_asks_for_is_passed_on_when_it_is_sane(string asked, string? passedOn)
    {
        await using var app = App();
        app.Http.On(HttpMethod.Post, SiteUrl, _ =>
        {
            var busy = FakeHttp.Text("{}", HttpStatusCode.TooManyRequests);
            busy.Headers.TryAddWithoutValidation("Retry-After", asked);
            return busy;
        });
        using var client = await app.SignedInClientAsync();

        var response = await client.PostJsonAsync(Url, Report());

        Assert.Equal("unavailable", await ReasonAsync(response, HttpStatusCode.ServiceUnavailable));
        Assert.Equal(passedOn, response.Headers.TryGetValues("Retry-After", out var values) ? values.Single() : null);
    }

    [Fact]
    public async Task No_network_is_try_again_later()
    {
        await using var app = App();
        app.Http.On(HttpMethod.Post, SiteUrl, _ => throw new HttpRequestException("offline"));
        using var client = await app.SignedInClientAsync();

        Assert.Equal("unavailable", await ReasonAsync(await client.PostJsonAsync(Url, Report()), HttpStatusCode.ServiceUnavailable));
    }

    [Theory]
    [InlineData(null, "https://codelifter.net/")] // a build without a token
    [InlineData(Token, null)] // codelifter.net switched off
    public async Task Without_a_token_or_a_site_nothing_is_sent(string? token, string? site)
    {
        await using var app = App(token, site);
        using var client = await app.SignedInClientAsync();

        Assert.Equal("unauthorized", await ReasonAsync(await client.PostJsonAsync(Url, Report()), HttpStatusCode.BadGateway));
        Assert.DoesNotContain(app.Http.Requests, r => r.Url.ToString().StartsWith(SiteUrl, StringComparison.Ordinal));
    }

    public static TheoryData<object> Refused => new()
    {
        Report(title: "  "),
        Report(title: new string('t', 201)),
        Report(body: new string('b', 8001)),
        Report(kind: "crash"),
        Report(reportId: null),
        Report(reportId: "8f14e45f-ceea-467f-a8d1-0f5a1c2b3d4e"), // a v4 id
        new { kind = "bug", title = "no metadata" },
    };

    [Theory]
    [MemberData(nameof(Refused), DisableDiscoveryEnumeration = true)]
    public async Task A_report_the_site_would_refuse_never_leaves(object report)
    {
        await using var app = App();
        using var client = await app.SignedInClientAsync();

        Assert.Equal("invalid", await ReasonAsync(await client.PostJsonAsync(Url, report), HttpStatusCode.BadRequest));
        Assert.DoesNotContain(app.Http.Requests, r => r.Url.ToString().StartsWith(SiteUrl, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Known_issues_are_read_without_the_token()
    {
        await using var app = App();
        app.Http.OnGet(SiteUrl, """
            {"items":[{"id":"7","title":"Chip stalls","status":"in_progress","votes":12},
                      {"id":8,"title":"New one","status":"open","votes":1},
                      {"id":"9"}]}
            """);
        using var client = await app.SignedInClientAsync();

        var view = await (await client.GetAsync($"{Url}/known-issues")).ReadAsync<FeedbackEndpoints.KnownIssuesView>();

        Assert.Equal([("7", "In progress", 12), ("8", null, 1)], view.Items.Select(i => (i.Id, i.Status, i.Votes)));
        Assert.Equal("https://codelifter.net/feedback/stagezero", view.BoardUrl);
        var read = Assert.Single(app.Http.Requests, r => r.Url.ToString().StartsWith(SiteUrl, StringComparison.Ordinal));
        Assert.Equal("?app=stagezero&kind=bug&open=true&sort=votes&limit=5", read.Url.Query);
        Assert.Null(read.Authorization);
    }

    [Theory]
    [InlineData("{}", HttpStatusCode.OK)]
    [InlineData("not json", HttpStatusCode.OK)]
    [InlineData("""{"items":[]}""", HttpStatusCode.NotFound)]
    public async Task A_failed_read_is_never_an_empty_list(string body, HttpStatusCode status)
    {
        await using var app = App();
        app.Http.OnGet(SiteUrl, body, status);
        using var client = await app.SignedInClientAsync();

        Assert.Equal("unavailable", await ReasonAsync(await client.GetAsync($"{Url}/known-issues"), HttpStatusCode.BadGateway));
    }

    [Fact]
    public async Task Needs_a_signed_in_operator()
    {
        await using var app = App();
        using var client = app.CreateApiClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync($"{Url}/known-issues")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostJsonAsync(Url, Report())).StatusCode);
        Assert.Empty(app.Http.Requests);
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData(" ", null)]
    [InlineData("$(FEEDBACK_TOKEN)", null)]
    [InlineData(" clfb_x ", "clfb_x")]
    public void A_blank_or_unexpanded_build_value_is_no_token(string? built, string? token) =>
        Assert.Equal(token, FeedbackOptions.UsableToken(built));
}
