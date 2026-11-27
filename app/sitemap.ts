import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl("http://localhost:3300");
  const routes = ["", "/pricing", "/about", "/faq", "/privacy", "/terms"];
  return routes.map((route) => ({
    url: `${siteUrl}${route || "/"}`,
    changeFrequency: route === "" || route === "/pricing" ? "weekly" : "monthly",
    priority: route === "" ? 1 : route === "/pricing" ? 0.9 : 0.7,
  }));
}
