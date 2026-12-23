using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpsPolicy;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SpaServices.AngularCli;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using System;

namespace DigitalKhatt
{
  public class Startup
  {
    public Startup(IConfiguration configuration)
    {
      Configuration = configuration;
    }

    public IConfiguration Configuration { get; }

    // This method gets called by the runtime. Use this method to add services to the container.
    public void ConfigureServices(IServiceCollection services)
    {

      // In production, the Angular files will be served from this directory
      services.AddSpaStaticFiles(configuration =>
      {
        configuration.RootPath = "angular/browser";
      });
    }

    // This method gets called by the runtime. Use this method to configure the HTTP request pipeline.
    public void Configure(IApplicationBuilder app, IWebHostEnvironment env)
    {
      if (env.EnvironmentName == "Development")
      {
        app.UseDeveloperExceptionPage();
      }
      else
      {
        app.UseExceptionHandler("/Error");
        // The default HSTS value is 30 days. You may want to change this for production scenarios, see https://aka.ms/aspnetcore-hsts.
        app.UseHsts();
      }

      app.Use(async (context, next) =>
      {
        var path = context.Request.Path;

        if (path.Equals("/ngsw.json", StringComparison.OrdinalIgnoreCase))
        {
          context.Response.Headers["Cache-Control"] = "no-store";
          context.Response.StatusCode = 404;
          return;
        }

        if (path.Equals("/ngsw-worker.js", StringComparison.OrdinalIgnoreCase))
        {
          context.Response.Headers["Cache-Control"] = "no-store";
          context.Response.ContentType = "application/javascript";
          await context.Response.WriteAsync(NgswSafetyNet.SafetyWorkerScript);
          return;
        }

        await next.Invoke();
      });

      var provider = new FileExtensionContentTypeProvider();
      // Add new mappings
      provider.Mappings[".mp"] = "text/plain";
      provider.Mappings[".properties"] = "text/plain";
      provider.Mappings[".fea"] = "text/plain";
      provider.Mappings[".webmanifest"] = "application/manifest+json";
      provider.Mappings[".dat"] = "application/octet-stream";
      provider.Mappings[".data"] = "application/octet-stream";
      provider.Mappings[".wasm"] = "application/wasm";
      provider.Mappings[".mem"] = "text/html";

      var staticFileOptions = new StaticFileOptions
      {
        ContentTypeProvider = provider,
        OnPrepareResponse = ctx =>
        {
          if (ctx.Context.Request.Path.StartsWithSegments("/assets/wasm_masahif") ||
              ctx.Context.Request.Path.StartsWithSegments("/assets/text-component"))
          {
            // The manifest identifies the matching main module, plugins and font data.
            // Only URLs carrying its content version can be cached indefinitely.
            ctx.Context.Response.Headers["Cache-Control"] = ctx.Context.Request.Query.ContainsKey("v")
              ? "public, max-age=31536000, immutable"
              : "no-cache";
          }
        }
      };

      app.UseStaticFiles(staticFileOptions);

      app.UseSpaStaticFiles(staticFileOptions);

      app.UseRouting();

      app.UseSpa(spa =>
      {
        // To learn more about options for serving an Angular SPA from ASP.NET Core,
        // see https://go.microsoft.com/fwlink/?linkid=864501

        spa.Options.SourcePath = "../site-angular";

        if (env.EnvironmentName == "Development")
        {
          //spa.UseAngularCliServer(npmScript: "start");
          spa.UseProxyToSpaDevelopmentServer("http://localhost:4200");
        }
      });




    }
  }
}
