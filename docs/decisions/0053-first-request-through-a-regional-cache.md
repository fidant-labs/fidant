# 0053: The first request after a release likely goes through a regional cache

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-576
- Features: hosting

This record amends 0045 (`0045-pages-bucket-in-eu-north-1.md`). Read the first bullet of 0045's "Consequences" and the last check of its runbook's step 4 with the replacements under "Replacements to 0045" below. Read 0045 with this one.

## Context

- 0045 expected the first request at an edge after a release, which fetches the page it no longer holds, to take well under 100 ms from Sweden, because a cold request straight to the bucket in eu-north-1 took 55 ms. FID-576's "Done when" asked the same. Step 4 of 0045's runbook measured it as its last check, and 0045 let nothing else merge, and step 5 run, only once step 4 had passed.
- Measured from Sweden on 2026-12-02, after #323's release had invalidated every path, through the edge ARN56-P4, as a browser asks, with brotli: the first request for each of eight pages was a `Miss` with its first byte after 159 to 276 ms. Each connection to the edge was ready after 18 to 109 ms, and 138 to 171 ms passed after that.
- CloudFront keeps a page apart for each encoding. The same pages asked for with gzip, or with no `accept-encoding`, were also first requests, and 129 to 221 ms passed after the connection was ready, so compressing the page at the edge is not what takes the time.
- A repeated request for a page was a `Hit` with its first byte after 23 to 43 ms. The first `Hit` right after a `Miss` sometimes took up to 108 ms.
- A cold request straight to S3's endpoint in eu-north-1 had its first byte after about 31 ms, 9 ms after its TLS was set up (0045 measured 55 ms for the same).
- If an edge doesn't hold an object, "the POP typically goes to the nearest regional edge cache to fetch it", and "When the origin is an Amazon S3 bucket and the request's optimal regional edge cache is in the same AWS Region as the S3 bucket, the POP skips the regional edge cache and goes directly to the S3 bucket" (https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/HowCloudFrontWorks.html, read 2026-12-02). CloudFront has 15 regional edge caches, "situated within AWS Regions", and that page names no Region for them (https://aws.amazon.com/cloudfront/features/, read 2026-12-02). "Amazon CloudFront offers Origin Shield in AWS Regions where CloudFront has a regional edge cache", says the Origin Shield page, which lists 14 Regions, eu-north-1 not among them, and names Europe (London), eu-west-2, as the Region to turn Origin Shield on in for an origin in eu-north-1 (https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-shield.html, read 2026-12-02).
- The measurements fit a `Miss` that leaves Sweden for a regional edge cache outside eu-north-1 and fetches the page from the bucket through it. No AWS page read for this record says which regional edge cache the Stockholm edge uses.
- Before #323, a request 3 s after the last took 360 to 410 ms (0045, Context).

## Options considered

| Option                                          | For                                                                             | Against                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accept the first request's time (chosen)        | Nothing changes or costs more. Most requests for a page at an edge are a `Hit`. | A `Miss` comes after a release, after the edge's day-long copy runs out, for each encoding, or after CloudFront evicts a page that is rarely asked for (https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Expiration.html, read 2026-12-02). A first request with brotli took 160 to 280 ms from Sweden. |
| Origin Shield                                   | A second cache tier that holds the pages for every edge.                        | AWS's page for the flat-rate plans lists it only under the Premium plan (https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html, read 2026-12-02), and for an origin in eu-north-1 it would be in London, so a `Miss` would still leave Sweden.                                   |
| A bucket in a Region with a regional edge cache | The edge would skip the regional edge cache, if it were the edge's nearest one. | Breaks the rule 0045 follows, that every AWS resource is in eu-north-1 unless AWS requires another Region, and the edge would still fetch from outside Sweden.                                                                                                                                                            |
| Ask for every page after each release           | The first visitor gets a `Hit`.                                                 | The release runs on GitHub's runners, whose requests reach the edges near them, not the ones near visitors in Sweden.                                                                                                                                                                                                     |

## Decision

- FID-576's target that the first request after a release take well under 100 ms from Sweden is dropped. The first request for a page at an edge after a release, or after the edge's copy runs out, took about 160 to 280 ms from Sweden with brotli on 2026-12-02, which fits a trip through a regional edge cache (Context).
- On 2026-12-02, the first five checks of 0045's step 4 printed what they must, and the last printed `Miss from cloudfront` and 0.224 s for `/sv/om`. The maintainer accepted that time, so step 4 counts as passed, which ends its merge freeze. #324, which changed only files under `.claude/`, merged during the freeze. Step 5 ran the same day: it ran step 4's first three checks again, and its own checks, and deleted `fidant-pages-<account>` with every version and delete marker.

### Replacements to 0045

- In "Consequences", the first bullet's "The first request at an edge after a release fetches the page from the bucket in eu-north-1, which took 55 ms from Sweden cold against 373 ms for the one in us-east-1 (see Context), so it is expected to take well under 100 ms. Step 4 of the runbook measures it." reads: "The first request at an edge after a release fetches the page from the bucket in eu-north-1, most likely through a regional edge cache outside eu-north-1, and took 160 to 280 ms from Sweden on 2026-12-02, against 360 to 410 ms for a request 3 s after the last while the bucket was in us-east-1 (see Context, and 0053)."
- In "Runbook", step 4's last check's "must print `Miss from cloudfront` and a time well under `0.1`, in seconds and counting the connection to the edge" reads: "must print `Miss from cloudfront` and a time, in seconds and counting the connection to the edge, which the step does not gate on (0053)".

## Consequences

- Repeated requests from Sweden were a `Hit` with the first byte after 23 to 43 ms, and up to 108 ms right after a `Miss`. A `Miss`, after a release, after the edge's day-long copy runs out, for a new encoding or after an eviction, took 160 to 280 ms with brotli.
- `fidant-pages-<account>` no longer exists, so anyone can create a bucket of that name, and 0045's rule that no stack, workflow or runbook but 0045's names it still holds (0045, "The origin").
- Which regional edge cache the Stockholm edge uses stays unknown. Were it in eu-north-1, the edge would skip it for this bucket, and a first request would show it.
- No code changes. In `docs/how-fidant-works.md`, the three places that described the first pages bucket as kept now say it was deleted.
