/** The free allowances are shared by all visitors, so pages of other sites may not spend them. */
export function fromOtherSite(req: Request): boolean {
  const from = req.headers.get("sec-fetch-site");
  return Boolean(from) && from !== "same-origin";
}
