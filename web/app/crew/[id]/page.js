"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { useAuth } from "@/hooks/useAuth";
import { useLanguage } from "@/context/LanguageContext";
import PublicNavbar from "@/components/PublicNavbar";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import StatusBadge from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import {
  MapPin,
  Briefcase,
  Award,
  Languages,
  IndianRupee,
  ExternalLink,
  AlertTriangle,
  ArrowRight,
  Wrench,
} from "lucide-react";

const safeHttpUrl = (raw, handlePrefix = "") => {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : handlePrefix
    ? `${handlePrefix}${trimmed.replace(/^@/, "")}`
    : "";
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
};

export default function PublicCrewProfilePage({ params }) {
  const { id: rawId } = use(params);
  const crewId = String(rawId || "").replace(/\D/g, "");
  const { isAuthenticated, userRole, isAdmin } = useAuth();
  const isOrganizer = userRole === "organizer" || userRole === "employer";
  const { isMalayalam } = useLanguage();

  const [crew, setCrew] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      if (!crewId) {
        setError(isMalayalam ? "സാധുവായ ക്രൂ പ്രൊഫൈൽ അല്ല." : "Invalid crew profile link.");
        setLoading(false);
        return;
      }
      try {
        const res = await apiFetch(`/api/crew/profile?phone=${encodeURIComponent(crewId)}`);
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && json.success && json.data) {
          setCrew(json.data);
        } else {
          setError(json.error || (isMalayalam ? "പ്രൊഫൈൽ കണ്ടെത്തിയില്ല." : "Crew profile not found."));
        }
      } catch {
        if (active) setError(isMalayalam ? "പ്രൊഫൈൽ ലോഡ് ചെയ്യാൻ കഴിഞ്ഞില്ല." : "Failed to load crew profile.");
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [crewId, isMalayalam]);

  const portfolio = crew?.portfolioLinks || {};
  const instagramHref = safeHttpUrl(portfolio.instagram, "https://instagram.com/");
  const youtubeHref = safeHttpUrl(portfolio.youtube, "https://youtube.com/");
  const driveHref = safeHttpUrl(portfolio.drive || portfolio.googleDrive);
  const fallbackHref = safeHttpUrl(crew?.portfolioLink);
  const hasPublicRate =
    crew?.showRate !== false &&
    crew?.rateVisibility !== "private" &&
    crew?.ratePerDay != null &&
    Number(crew.ratePerDay) > 0;
  const contactHref = isOrganizer || isAdmin ? `/organizer/crew/${crewId}` : "/login";

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {isAuthenticated ? <Header /> : <PublicNavbar />}
      <main className="flex-1 max-w-4xl mx-auto px-4 py-10 w-full">
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : error || !crew ? (
          <div className="max-w-md mx-auto bg-card border border-border rounded-2xl p-8 text-center space-y-4">
            <AlertTriangle className="w-10 h-10 text-destructive mx-auto" />
            <h1 className="text-lg font-bold">{isMalayalam ? "പ്രൊഫൈൽ ലഭ്യമല്ല" : "Profile Unavailable"}</h1>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button asChild>
              <Link href="/">{isMalayalam ? "ഹോം പേജിലേക്ക്" : "Return Home"}</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-card border border-border rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-bold">{crew.name}</h1>
                  <StatusBadge status={crew.available ? "available" : "busy"} />
                </div>
                <p className="text-sm font-medium text-primary">
                  {Array.isArray(crew.roles) && crew.roles.length ? crew.roles.join(" · ") : crew.role}
                </p>
                <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                  {crew.city && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-primary" />
                      {crew.city}
                      {crew.district && crew.district !== crew.city ? `, ${crew.district}` : ""}
                    </span>
                  )}
                  {crew.experience && (
                    <span className="inline-flex items-center gap-1">
                      <Briefcase className="w-3.5 h-3.5 text-primary" />
                      {crew.experience}
                    </span>
                  )}
                  {hasPublicRate && (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                      <IndianRupee className="w-3.5 h-3.5" />
                      ₹{Number(crew.ratePerDay).toLocaleString("en-IN")}/day
                    </span>
                  )}
                </div>
                {crew.associationMembership?.verified && crew.associationMembership?.name && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                    <Award className="w-3.5 h-3.5" />
                    {crew.associationMembership.name}
                  </span>
                )}
              </div>

              <Button asChild className="shrink-0">
                <Link href={contactHref} className="inline-flex items-center gap-2">
                  {isOrganizer || isAdmin
                    ? isMalayalam
                      ? "ബന്ധപ്പെടുക / ഹോൾഡ് ചെയ്യുക"
                      : "View Full Profile & Contact"
                    : isMalayalam
                    ? "ബന്ധപ്പെടാൻ സൈൻ ഇൻ ചെയ്യുക"
                    : "Sign In to Contact"}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Button>
            </div>

            {crew.bio && (
              <div className="bg-card border border-border rounded-2xl p-6 space-y-2">
                <h2 className="text-sm font-bold">{isMalayalam ? "വിവരണം" : "About"}</h2>
                <p className="text-sm text-muted-foreground leading-relaxed">{crew.bio}</p>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-6">
              {Array.isArray(crew.languages) && crew.languages.length > 0 && (
                <div className="bg-card border border-border rounded-2xl p-6 space-y-3">
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <Languages className="w-4 h-4 text-primary" />
                    {isMalayalam ? "ഭാഷകൾ" : "Languages"}
                  </h2>
                  <p className="text-xs text-muted-foreground">{crew.languages.join(", ")}</p>
                </div>
              )}

              {Array.isArray(crew.equipmentOwned) && crew.equipmentOwned.length > 0 && (
                <div className="bg-card border border-border rounded-2xl p-6 space-y-3">
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-primary" />
                    {isMalayalam ? "ഉപകരണങ്ങൾ" : "Equipment"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {crew.equipmentOwned.map((g) => g.name || g).filter(Boolean).join(", ")}
                  </p>
                </div>
              )}
            </div>

            {(instagramHref || youtubeHref || driveHref || fallbackHref) && (
              <div className="bg-card border border-border rounded-2xl p-6 space-y-3">
                <h2 className="text-sm font-bold">{isMalayalam ? "പോർട്ട്ഫോളിയോ" : "Portfolio"}</h2>
                <div className="flex flex-wrap gap-3">
                  {instagramHref && (
                    <a href={instagramHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-muted hover:bg-muted/80">
                      Instagram <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {youtubeHref && (
                    <a href={youtubeHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-muted hover:bg-muted/80">
                      YouTube <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {driveHref && (
                    <a href={driveHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-muted hover:bg-muted/80">
                      Google Drive <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {fallbackHref && (
                    <a href={fallbackHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-muted hover:bg-muted/80">
                      Portfolio <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}

