# Lifted.BlazorAuth.Basic

A simple, ready-to-use authentication library for Blazor applications with beautiful MudBlazor UI components. Get up and running with email/password authentication in minutes!

## ✨ Features

- 🔐 **Email/Password Authentication** - Secure authentication with BCrypt password hashing
- 👤 **First-run Setup** - One form creates the first admin (email + password); no email round-trip
- ✉️ **Email Verification** - 6-digit codes for verifying a changed address
- 🔑 **Password Reset** - Secure password reset workflow with email codes
- 📱 **Two-factor sign-in** - Authenticator-app codes (TOTP), single-use recovery codes and passkeys (WebAuthn)
- ☑️ **Setup Opt-ins** - Optional `ISignupOptIn` hook adds checkboxes (newsletter, product updates) to the setup form
- 🎨 **MudBlazor UI** - Beautiful, responsive UI components out of the box
- 🗄️ **Entity Framework Core** - Built-in database integration
- 🔒 **Route Protection** - Simple `<RequireAuth>` component to protect pages
- 🧩 **Extensible** - Easy to customize and extend for your needs

## 📦 Installation

Install the package via NuGet:

```bash
dotnet add package Lifted.BlazorAuth.Basic
```

Or via Package Manager Console:

```powershell
Install-Package Lifted.BlazorAuth.Basic
```

## 🚀 Quick Start

### 1. Create Your DbContext

Inherit from `BasicAuthDbContext` to get the User table:

```csharp
using Lifted.BlazorAuth.Basic.Data;
using Microsoft.EntityFrameworkCore;

public class ApplicationDbContext : BasicAuthDbContext
{
    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
        : base(options)
    {
    }
    
    // Add your own DbSets here
    // public DbSet<YourEntity> YourEntities { get; set; }
}
```

### 2. Implement IEmailService

Create an email service to send verification and reset codes:

```csharp
using Lifted.BlazorAuth.Basic.Services;

public class EmailService : IEmailService
{
    public async Task SendVerificationCodeAsync(string toEmail, string code)
    {
        // Send verification email with the code
        // Use your preferred email provider (SendGrid, SMTP, etc.)
    }
    
    public async Task SendPasswordResetCodeAsync(string toEmail, string code)
    {
        // Send password reset email with the code
    }
    
    public async Task<bool> IsConfiguredAsync()
    {
        // Return true if email can actually be sent. When this is false, the Forgot
        // Password and Change Password pages tell the user the code was written to the
        // server log and quote LoggedPasswordResetCodeHeading / LoggedVerificationCodeHeading
        // (defaults: "PASSWORD RESET CODE" / "VERIFICATION CODE"; override them to match
        // your log output), so log it under that heading in that case.
        return true;
    }
}
```

### 3. Configure Services in Program.cs

```csharp
using Lifted.BlazorAuth.Basic.Data;
using Lifted.BlazorAuth.Basic.Services;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// Add MudBlazor
builder.Services.AddMudServices();

// Add DbContext
builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseSqlite("Data Source=app.db"));

// Register BasicAuthDbContext for the library
builder.Services.AddScoped<BasicAuthDbContext>(sp => 
    sp.GetRequiredService<ApplicationDbContext>());

// Register Email Service
builder.Services.AddScoped<IEmailService, EmailService>();

// Register Auth Service
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<IUserReader, UserReader>();
builder.Services.AddScoped<IUserWriter, UserWriter>();

var app = builder.Build();

// Run migrations
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
    db.Database.Migrate();
}

app.Run();
```

### 3b. Optional: opt-in boxes on the setup form

Register an `ISignupOptIn` to add unchecked boxes (a newsletter, product updates) to
the account-creation form. Nothing in the library depends on it; with no registration the
form has no boxes. `SubmitAsync` runs once, after the account exists, only when a box was
ticked, and must report rather than throw: the account is never affected by its outcome.

```csharp
public class NewsletterOptIn : ISignupOptIn
{
    public IReadOnlyList<SignupOptInChoice> Choices { get; } = new[]
    {
        new SignupOptInChoice("newsletter", "Send me the newsletter", "One confirmation email; unsubscribe any time."),
    };

    public async Task<SignupOptInResult> SubmitAsync(string email, IReadOnlyCollection<string> selectedKeys, CancellationToken ct = default)
    {
        // POST to your mailing service here; return what to tell the user.
        return new SignupOptInResult(Sent: true, Message: "Check your inbox to confirm.");
    }
}

builder.Services.AddScoped<ISignupOptIn, NewsletterOptIn>();
```

### 4. Add to _Imports.razor

```razor
@using Lifted.BlazorAuth.Basic.Components
@using Lifted.BlazorAuth.Basic.Services
@using MudBlazor
```

### 5. Update App.razor or Routes.razor

Make sure component discovery includes the library:

```razor
<Router AppAssembly="@typeof(App).Assembly" 
        AdditionalAssemblies="new[] { typeof(Lifted.BlazorAuth.Basic.Components.Login).Assembly }">
    <Found Context="routeData">
        <RouteView RouteData="@routeData" DefaultLayout="@typeof(MainLayout)" />
    </Found>
</Router>
```

### 6. Add MudBlazor to MainLayout.razor

```razor
<MudThemeProvider />
<MudPopoverProvider />
<MudDialogProvider />
<MudSnackbarProvider />

@Body
```

### 7. Protect Your Pages

Use the `<RequireAuth>` component to protect pages:

```razor
@page "/dashboard"

<RequireAuth>
    <h1>Protected Dashboard</h1>
    <p>Only authenticated users can see this!</p>
</RequireAuth>
```

## 📄 Available Pages

The library provides these routes out of the box:

- `/login` - Login page
- `/setup` - Initial admin account setup (only shown if no users exist)
- `/forgot-password` - Request password reset
- `/reset-password` - Reset password with code

## 🗄️ Database Schema

The library creates a `Users` table with these fields:

- `Id` (int, primary key)
- `Email` (string, unique)
- `PasswordHash` (string)
- `IsEmailVerified` (bool)
- `EmailVerificationCode` (string, nullable)
- `EmailVerificationCodeExpiry` (DateTime, nullable)
- `PasswordResetCode` (string, nullable)
- `PasswordResetCodeExpiry` (DateTime, nullable)
- `CreatedAt` (DateTime)
- `UpdatedAt` (DateTime)
- `TwoFactorEnabled` (bool), `ProtectedAuthenticatorKey` (string, nullable: a Data
  Protection payload, never the key itself), `AuthenticatorLastUsedStep` (long, nullable)

Two-factor adds two tables, keyed by UUID v7s the library mints, deleted with their user:

- `UserRecoveryCodes`: `UserId`, `CodeHash` (SHA-256 of the normalized code), `CreatedAt`, `UsedAt`
- `UserPasskeys`: `UserId`, `CredentialId` (unique), `PublicKey`, `UserHandle`, `SignCount`,
  `Transports`, `AaGuid`, backup flags, `Name`, `CreatedAt`, `LastUsedAt`

Upgrading from a version without them: add a migration in your app (`dotnet ef migrations
add AddTwoFactor`).

## 🛡️ Brute-force protection

Built in, no configuration: six-digit codes from a cryptographic source, compared in
constant time and void after 5 wrong guesses; a 15-minute account lockout after 5 wrong
passwords in a row; and a per-address throttle (10 failures per 15 minutes) on sign-in and
on password reset. Register the pieces alongside `AuthService`:

```csharp
builder.Services.AddHttpContextAccessor();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IAuthThrottle, AuthThrottle>();
builder.Services.AddScoped<ClientAddress>();
builder.Services.AddScoped<CircuitHandler, ClientAddressCircuitHandler>();
```

The address comes from the circuit's connection, so put `UseForwardedHeaders()` first when
the app sits behind a proxy.

## 📱 Two-factor sign-in

Off for every account until its owner turns it on. Register the services alongside
`AuthService` (which now takes `ITwoFactorService` in its constructor) and ASP.NET Data
Protection, which encrypts the authenticator key:

```csharp
builder.Services.AddDataProtection();   // persist the key ring, or keys are lost on restart
builder.Services.AddSingleton(new TwoFactorOptions { Issuer = "My App" });
builder.Services.AddScoped<ITwoFactorStore, TwoFactorStore>();
builder.Services.AddScoped<ITwoFactorService, TwoFactorService>();
builder.Services.AddSingleton<ITwoFactorChallengeStore, InMemoryTwoFactorChallengeStore>();
```

- **Turning it on.** `GetAuthenticatorSetupAsync` returns a key and an `otpauth://` link for
  the authenticator app; `EnableAsync` with a code from it turns two-factor on and returns
  10 recovery codes, shown once and stored only as hashes.
- **Signing in.** With two-factor on, `LoginAsync` with the right password returns
  `RequiresTwoFactor` and a `TwoFactorToken` (single use, 5 minutes) instead of signing in.
  `CompleteTwoFactorAsync(token, proof)` takes a `TwoFactorProof.AuthenticatorCode`,
  `RecoveryCode` or `Passkey`; wrong answers count toward the same lockout and address
  throttle as wrong passwords. `SignInExpired` means start again from the password.
- **Passkeys.** `BeginPasskeyRegistrationAsync` / `CompletePasskeyRegistrationAsync` register one;
  `GetPasskeyAssertionOptionsAsync(token, relyingParty)` lists only that user's credentials.
  The relying party is your host name and origin. The bundled Blazor `Login` page takes
  codes and recovery codes but has no passkey button (it needs the browser's WebAuthn
  API); call `CompleteTwoFactorAsync` with `TwoFactorProof.Passkey` from your own UI.
- **Lost device.** `TwoFactorService.TurnOffAsync(db, user)` clears the key, recovery
  codes and passkeys for a support or command-line path; save the context afterwards.
- **More than one server?** The challenge store is in memory; supply a shared
  `ITwoFactorChallengeStore`.

## 🔧 Advanced Configuration

### Custom User Properties

Extend the `User` class to add custom properties:

```csharp
// This is not directly supported in v0.0.1
// Consider creating a separate UserProfile table linked to User.Id
```

### Customize UI Components

The components use MudBlazor, so you can customize the theme in your app.

### Using a Different UI Framework

**Don't want to use MudBlazor?** No problem! The library's core services (`IAuthService`, `IUserReader`, `IUserWriter`) are completely UI-agnostic. You can build your own UI components using any Blazor UI framework (Radzen, Ant Design, FluentUI, or plain Bootstrap) and simply consume the same services:

```csharp
@inject IAuthService AuthService
@inject NavigationManager Navigation

<YourCustomLoginForm>
    <button @onclick="HandleLogin">Login</button>
</YourCustomLoginForm>

@code {
    private async Task HandleLogin()
    {
        var result = await AuthService.LoginAsync(email, password);
        if (result.Success)
        {
            Navigation.NavigateTo("/");
        }
    }
}
```

The included MudBlazor components are just a reference implementation - feel free to replace them entirely with your own UI while keeping all the authentication logic, database models, and services!

### Using It Behind a Web API (cookie sessions)

`AuthService` keeps the signed-in user for the lifetime of its DI scope. In Blazor Server that
is the circuit; in a Web API every request is a new scope, so the host keeps the session itself
(an auth cookie, a token) and calls `ResumeAsync` at the start of each request to make that user
current again. It returns `false` when the account no longer exists, is inactive, or is locked
out, and the host should then end the session:

```csharp
// In CookieAuthenticationEvents.OnValidatePrincipal, for example:
var auth = context.HttpContext.RequestServices.GetRequiredService<IAuthService>();
if (!int.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
    || !await auth.ResumeAsync(id))
{
    context.RejectPrincipal();
}
```

After that, the account flows that act on the current user (`ChangePasswordAsync`,
`SendEmailVerificationCodeAsync`, `VerifyEmailCodeAsync`, `UpdateEmailAsync`) work per request.
`ClientAddress` reads the request's own address there, so the brute-force throttle needs no
circuit handler. StageZero is the reference: `StageZero/Api/Session.cs` and
`StageZero/Api/AuthEndpoints.cs`. `ResumeAsync` is a default interface member, so an existing
`IAuthService` implementation keeps compiling (and resumes no one until it overrides it).

## � Publishing to NuGet

This package includes a GitHub Actions workflow for automated NuGet publishing. Here's how to set it up:

### Prerequisites

1. **NuGet.org API Key**
   - Go to [NuGet.org](https://www.nuget.org/)
   - Sign in and go to your account settings
   - Create a new API key with "Push" permissions
   - Copy the API key (you won't see it again!)

2. **Make the key available to CI**
   - In this repo, CI reads `NUGET_API_KEY` from the `ci` item of the 1Password vault
     `APP-StageZero`, through the repo's one GitHub secret `OP_SA_APP`
     (see `..Documentation/NUGET_PUBLISHING.md`).
   - In your own fork, either do the same or replace the 1Password step in
     `.github/workflows/basic-auth-nuget-publish.yml` with your own source for
     `NUGET_API_KEY`.

### Publishing Workflow

The GitHub Actions workflow (`.github/workflows/basic-auth-nuget-publish.yml`) automatically:

**On every push/PR:**
- ✅ Builds the project
- ✅ Runs tests (if any)
- ✅ Creates NuGet package
- ✅ Uploads package as artifact

**On version tags (e.g., `v0.0.1`):**
- 🚀 Publishes to NuGet.org
- 📦 Publishes to GitHub Packages

**On main/master branch:**
- 📦 Publishes to GitHub Packages only

### How to Publish a New Version

1. **Update version in `.csproj`:**
   ```xml
   <Version>0.0.2</Version>
   ```

2. **Commit and push changes:**
   ```bash
   git add .
   git commit -m "Bump version to 0.0.2"
   git push
   ```

3. **Create and push a version tag:**
   ```bash
   git tag v0.0.2
   git push origin v0.0.2
   ```

4. **Watch the workflow:**
   - Go to your repository's "Actions" tab
   - Watch the build and publish process
   - Package will appear on NuGet.org in a few minutes!

### Manual Publishing

You can also publish manually:

```bash
# Build the package
dotnet pack Lifted.BlazorAuth.Basic/Lifted.BlazorAuth.Basic.csproj -c Release -o ./nupkgs

# Publish to NuGet.org
dotnet nuget push ./nupkgs/Lifted.BlazorAuth.Basic.*.nupkg \
  --api-key YOUR_API_KEY \
  --source https://api.nuget.org/v3/index.json
```

## �📝 License

MIT License - feel free to use in personal and commercial projects!

## 🤝 Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

## 📧 Support

For issues and questions, please use the GitHub issue tracker.

