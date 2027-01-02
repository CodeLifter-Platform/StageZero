using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace StageZero.Data.Migrations.Postgres
{
    /// <inheritdoc />
    public partial class TunnelPerDomain : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CloudflareZoneId",
                table: "TunnelRoutes",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            // Until now one tunnel in one zone carried every route, so every route keeps exactly
            // that domain. The reader used the lowest-numbered row; any other was never in use.
            migrationBuilder.Sql("""
                DELETE FROM "TunnelConfigs" WHERE "Id" > (SELECT MIN("Id") FROM "TunnelConfigs");
                """);
            migrationBuilder.Sql("""
                UPDATE "TunnelRoutes" SET "CloudflareZoneId" =
                    (SELECT NULLIF("CloudflareZoneId", '') FROM "TunnelConfigs" ORDER BY "Id" LIMIT 1);
                """);

            migrationBuilder.CreateIndex(
                name: "IX_TunnelConfigs_CloudflareZoneId",
                table: "TunnelConfigs",
                column: "CloudflareZoneId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_TunnelConfigs_CloudflareZoneId",
                table: "TunnelConfigs");

            migrationBuilder.DropColumn(
                name: "CloudflareZoneId",
                table: "TunnelRoutes");
        }
    }
}
