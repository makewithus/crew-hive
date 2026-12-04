"use client";

import { useEffect, useMemo } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";

// Paths that don't require authentication
const PUBLIC_PATHS = [
  "/",
  "/login",
  "/auth/phone",
  "/auth/verify-otp",
  "/auth/role-selection",
  "/crew/verify",
];

export const AuthGuard = ({ children, requiredRole = null, allowedRoles = null }) => {
  const {
    currentUser,
    userRole: authUserRole,
    userApproved,
    isAdmin,
    isSuperAdmin,
    loading,
    isAuthenticated,
    refreshUser,
  } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const userRole = authUserRole;
  const allowedKey = Array.isArray(allowedRoles) && allowedRoles.length > 0 ? allowedRoles.join(",") : "";
  const acceptedRoles = useMemo(
    () => (allowedKey ? allowedKey.split(",") : requiredRole ? [requiredRole] : null),
    [allowedKey, requiredRole]
  );

  useEffect(() => {
    if (loading) return;

    // Not authenticated → login
    if (!isAuthenticated || !currentUser) {
      router.push("/login");
      return;
    }

    // Admin/super_admin bypasses approval + role checks
    if (isAdmin) return;

    // If authenticated but userRole is missing, attempt to refresh role from server
    if (acceptedRoles && !userRole && refreshUser) {
      refreshUser().then((res) => {
        if (!res?.role) {
          // If no profile exists yet, redirect to onboarding
          if (acceptedRoles.includes("crew")) router.push("/crew/onboarding");
          else if (acceptedRoles.includes("organizer")) router.push("/recruiter/register");
        }
      });
      return;
    }

    // Role mismatch → redirect to the correct dashboard
    if (acceptedRoles && userRole && !acceptedRoles.includes(userRole)) {
      if (userRole === "crew") router.push("/crew/dashboard");
      else if (userRole === "organizer" || userRole === "employer")
        router.push("/organizer/dashboard");
      else if (userRole === "admin") router.push("/admin/dashboard");
      return;
    }
  }, [
    loading,
    isAuthenticated,
    currentUser,
    userRole,
    userApproved,
    isAdmin,
    isSuperAdmin,
    acceptedRoles,
    router,
    pathname,
    refreshUser,
  ]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0D0D0D]">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-[#F5A623] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-zinc-400 text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) return null;

  // If authenticated but userRole is still resolving, show loader instead of blank screen
  if (acceptedRoles && !userRole && !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0D0D0D]">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-[#F5A623] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-zinc-400 text-sm">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  if (acceptedRoles && userRole && !acceptedRoles.includes(userRole) && !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0D0D0D]">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-[#F5A623] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-zinc-400 text-sm">Redirecting...</p>
        </div>
      </div>
    );
  }

  return children;
};

export default AuthGuard;
