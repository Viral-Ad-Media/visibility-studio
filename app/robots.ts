import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl("http://localhost:3300");
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/about", "/pricing", "/faq", "/privacy", "/terms"],
        disallow: [
          "/app",
          "/offline",
          "/admin",
          "/billing",
          "/api",
          "/auth",
          "/onboarding",
          "/reset-password",
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
