const url = new URL(location.href)
const browserHome =
  url.pathname === "/" &&
  !url.hash &&
  !window.openscienceDesktop &&
  [...url.searchParams.keys()].every((key) => key === "project" || key === "session")

if (browserHome) {
  url.pathname = "/lite"
  history.replaceState(history.state, "", url)
}
if (url.pathname.replace(/\/$/, "") === "/lite") {
  void import("./lite/entry")
} else {
  void import("./entry")
}
