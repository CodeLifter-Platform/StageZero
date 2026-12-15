using Lifted.BlazorAuth.Basic.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using StageZero.Data;

namespace StageZero.Services.Cli;

/// <summary>
/// <c>StageZero reset-two-factor &lt;email&gt;</c>: for an operator who lost the phone with their
/// authenticator (and their recovery codes). Turns two-factor sign-in off from the server
/// itself and removes the authenticator key, the recovery codes and every passkey, so nothing
/// on the lost device works again. The password is unchanged; sign in with it and set
/// two-factor up again. Whoever can run this controls the server, which is who may.
/// </summary>
public static class ResetTwoFactorCommand
{
    public const string Name = "reset-two-factor";

    public static async Task<int> RunAsync(DatabaseSettings database, string[] args, TextWriter output)
    {
        if (args.Length != 2)
        {
            await output.WriteLineAsync($"Usage: StageZero {Name} <email>");
            return 2;
        }

        var email = args[1];
        await DatabaseInitializer.InitializeAsync(database, NullLogger.Instance);
        await using var db = database.CreateContext();

        var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email);
        if (user is null)
        {
            var known = await db.Users.Select(u => u.Email).OrderBy(e => e).ToListAsync();
            await output.WriteLineAsync($"No account with the email {email}.");
            await output.WriteLineAsync(known.Count == 0
                ? "There are no accounts yet: open the app and complete /setup."
                : $"Accounts: {string.Join(", ", known)}");
            return 1;
        }

        var wasOn = user.TwoFactorEnabled;
        await TwoFactorService.TurnOffAsync(db, user);
        await db.SaveChangesAsync();

        await output.WriteLineAsync(wasOn
            ? $"Two-factor sign-in is off for {user.Email}. Its authenticator key, recovery codes and passkeys are removed."
            : $"Two-factor sign-in was not on for {user.Email}; any leftover authenticator key, recovery codes and passkeys are removed.");
        await output.WriteLineAsync("Sign in with the password, then set two-factor up again under Settings → Sign-in security.");
        return 0;
    }
}
