using Microsoft.EntityFrameworkCore;
using Lifted.BlazorAuth.Basic.Models;

namespace Lifted.BlazorAuth.Basic.Data;

/// <summary>
/// Basic authentication database context: users, and their recovery codes and passkeys.
/// </summary>
public class BasicAuthDbContext : DbContext
{
    public BasicAuthDbContext(DbContextOptions options)
        : base(options)
    {
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<UserRecoveryCode> UserRecoveryCodes => Set<UserRecoveryCode>();
    public DbSet<UserPasskey> UserPasskeys => Set<UserPasskey>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        // Configure User entity
        builder.Entity<User>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Email).HasMaxLength(255).IsRequired();
            entity.Property(e => e.PasswordHash).IsRequired();
            entity.HasIndex(e => e.Email).IsUnique();
            entity.Property(e => e.ProtectedAuthenticatorKey).HasMaxLength(1000);
        });

        // Two-factor sign-in. Both go with their user.
        builder.Entity<UserRecoveryCode>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.Property(e => e.CodeHash).HasMaxLength(64).IsRequired();
            entity.HasIndex(e => new { e.UserId, e.CodeHash });
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserPasskey>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedNever();
            entity.Property(e => e.CredentialId).HasMaxLength(1023).IsRequired();
            entity.HasIndex(e => e.CredentialId).IsUnique();
            entity.HasIndex(e => e.UserId);
            entity.Property(e => e.PublicKey).IsRequired();
            entity.Property(e => e.UserHandle).HasMaxLength(64).IsRequired();
            entity.Property(e => e.Name).HasMaxLength(200).IsRequired();
            entity.Property(e => e.Transports).HasMaxLength(200);
            entity.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
        });
    }
}

