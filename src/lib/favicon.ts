export function environmentFavicon(host: string, development: boolean) {
  const hostname = host.split(",")[0].trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    hostname === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  ) {
    return "/favicon-local-badge.svg";
  }
  if (development || /(^|[.-])dev(elopment)?([.-]|$)/.test(hostname)) {
    return "/favicon-dev-badge.svg";
  }
}
