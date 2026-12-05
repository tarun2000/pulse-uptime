import { NextResponse, type NextRequest } from "next/server";

// Cookies are host-scoped (not port-scoped), so cookies set by the API on localhost:4000 are
// visible here on localhost:3000. We only check presence; the API does real verification.
const APP_PREFIXES = ["/monitors", "/incidents", "/status-pages", "/alerts"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = req.cookies.has("pulse_rt") || req.cookies.has("pulse_at");

  if (APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) && !hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }
  if ((pathname === "/login" || pathname === "/signup") && hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/monitors";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/monitors/:path*", "/incidents/:path*", "/status-pages/:path*", "/alerts/:path*", "/login", "/signup"] };
