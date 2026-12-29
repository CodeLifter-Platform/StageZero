using Microsoft.Extensions.Configuration;

namespace StageZero.Services.CodeLifter;

/// <summary>
/// Where StageZero talks to codelifter.net: the first-run registration, the email
/// options on Settings, the manage link and Help &amp; Feedback. Read from the <c>CodeLifter</c> configuration section
/// (<c>CodeLifter__SubscriptionsUrl</c> in <c>.env</c>). A blank URL turns all of it off
/// entirely, for a fork or an air-gapped install.
/// </summary>
public sealed class CodeLifterSubscriptionsOptions
{
    public const string SectionName = "CodeLifter";
    public const string DefaultSubscriptionsUrl = "https://codelifter.net/api/subscriptions";
    public const string DefaultAppId = "stagezero";

    /// <summary>The subscriptions endpoint. Blank disables the opt-ins.</summary>
    public string? SubscriptionsUrl { get; init; } = DefaultSubscriptionsUrl;

    /// <summary>This app's id in the codelifter.net registry.</summary>
    public string AppId { get; init; } = DefaultAppId;

    public bool Enabled => Uri.TryCreate(SubscriptionsUrl, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp);

    /// <summary>The registration endpoint on the same site as <see cref="SubscriptionsUrl"/>, or null when off.</summary>
    public Uri? RegisterUrl => Enabled ? new Uri(new Uri(SubscriptionsUrl!), "/api/app-users/register") : null;

    /// <summary>The manage-link endpoint on the same site, or null when off.</summary>
    public Uri? ManageLinkUrl => Enabled ? new Uri(new Uri(SubscriptionsUrl!), "/api/subscriptions/manage-link") : null;

    /// <summary>The site itself, or null when off. Help &amp; Feedback reads and posts under it.</summary>
    public Uri? SiteUrl => Enabled ? new Uri(new Uri(SubscriptionsUrl!), "/") : null;

    public static CodeLifterSubscriptionsOptions FromConfiguration(IConfiguration configuration)
    {
        var section = configuration.GetSection(SectionName);
        var url = section["SubscriptionsUrl"];
        var appId = section["AppId"]?.Trim();

        return new CodeLifterSubscriptionsOptions
        {
            // Absent means the default; present-but-blank means off.
            SubscriptionsUrl = url is null ? DefaultSubscriptionsUrl : url.Trim(),
            AppId = string.IsNullOrEmpty(appId) ? DefaultAppId : appId,
        };
    }
}
