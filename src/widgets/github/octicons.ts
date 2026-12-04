// GitHub's pull-request icon, from Octicons (https://primer.style/octicons,
// MIT, © GitHub, Inc.; credited on /credits). The 16px glyph's path data
// only: Github.astro draws it inline, in the label's ink (currentColor),
// never GitHub's green. Only git-pull-request: an upstream day marks that a
// PR was opened, not how it ended (tracking merged and closed was too
// cluttered). Build time only: none of this is in the card's script.

/** The 16×16 viewBox the glyph is drawn in. */
export const OCTICON_VIEWBOX = "0 0 16 16";

/** git-pull-request: an upstream day's label, and the rest label's "N upstream". */
export const PR_OPEN = "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z";
