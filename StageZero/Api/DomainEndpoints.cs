using StageZero.Services.Domains;

namespace StageZero.Api;

/// <summary>
/// The domains StageZero manages: what the picker lists. Each is a Cloudflare zone, and its ID
/// is how the tunnel endpoints are told which domain they are about.
/// </summary>
public static class DomainEndpoints
{
    public static void MapDomainEndpoints(this IEndpointRouteBuilder api)
    {
        var domains = api.MapGroup("/domains").RequireAuthorization(Session.OperatorPolicy).WithUserFacingErrors();

        domains.MapGet("/", (IDomainService service) => service.GetDomainsAsync());

        domains.MapPost("/", (AddDomainRequest request, IDomainService service) =>
            service.AddDomainAsync(request.ZoneId ?? string.Empty));

        domains.MapDelete("/{zoneId}", async (string zoneId, IDomainService service) =>
        {
            await service.RemoveDomainAsync(zoneId);
            return Results.NoContent();
        });
    }

    public sealed record AddDomainRequest(string? ZoneId);
}
