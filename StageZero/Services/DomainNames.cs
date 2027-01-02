namespace StageZero.Services;

/// <summary>Which domain a hostname belongs to.</summary>
public static class DomainNames
{
    /// <summary>True for the domain itself and any name under it, whatever the case.</summary>
    public static bool IsWithin(string hostname, string domain)
    {
        hostname = Normalize(hostname);
        domain = Normalize(domain);
        return domain.Length > 0
               && (hostname == domain || hostname.EndsWith("." + domain, StringComparison.Ordinal));
    }

    /// <summary>
    /// The candidate the hostname belongs to, or null. With both example.com and
    /// lab.example.com, app.lab.example.com is the second's.
    /// </summary>
    public static T? MostSpecific<T>(string hostname, IEnumerable<T> candidates, Func<T, string?> name) where T : class =>
        candidates
            .Where(c => name(c) is { } n && IsWithin(hostname, n))
            .OrderByDescending(c => name(c)!.Length)
            .FirstOrDefault();

    private static string Normalize(string name) => name.Trim().TrimEnd('.').ToLowerInvariant();
}
