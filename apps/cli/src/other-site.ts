// What the CLI says of a link for another site than the one it uses. Pure.

/** A host of letters, digits, dots and hyphens, or an IPv6 address, as `URL.origin` writes them. */
const PLAIN_ORIGIN = /^https:\/\/(?:[a-z\d.-]+|\[[\da-f:]+\])(?::\d+)?$/;

/**
 * Why a `link` for the origin `theirs` can't be used on `ours`. Whoever made the link chose
 * `theirs`, and the person may paste it into a shell, so it is shown only when it is plain (0233 point 5).
 */
export function otherSite(link: string, theirs: string, ours: string, serves: string): string {
  if (theirs.startsWith("http:")) {
    return `The ${link} link starts with http://, and the CLI uses only https:// sites.`;
  }
  if (!PLAIN_ORIGIN.test(theirs)) {
    return `The ${link} link is for another site than ${ours}, and that site's address holds characters that don't belong in one, so it isn't shown and can't be used.`;
  }
  return `The ${link} link is for ${theirs}, not ${ours}. That is another site, which would then serve the ${serves}: pass --origin ${theirs} only if you trust it.`;
}
