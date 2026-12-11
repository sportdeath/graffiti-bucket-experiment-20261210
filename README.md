# Can GitHub serve 10,000 Graffiti objects?

A signed-out Chromium browser retrieved and SHA-256-verified all 10,000 synthetic binary objects in **13.67 seconds as individual raw files at concurrency 512** (14.13 s at 128, 46.03 s at 24, and 118.92 s at 8), **4.02 seconds as 256 blocks**, and **2.03–2.31 seconds as one snapshot**. No HTTP 403 or 429 occurred in those runs. For 100 scattered objects in the same repository, individual files were slightly faster and used 36× less bandwidth than blocks.

These are storage-only measurements from one network on December 10, 2026. They exclude inbox queries, DID resolution, decryption, Graffiti signature checks and rendering. This repository contains only generated benchmark data and experiment code. [Machine-readable results](bench/results.json) and [reproduction instructions](bench/README.md) are included.

## What the browser measured

The fixture contains 5,000 values of 512 bytes, 3,000 of 2 KiB, 1,500 of 8 KiB and 500 of 30 KiB. Their contents and 16-byte keys are pseudorandom. The total payload is 36.352 MB. All MB figures below are decimal. The browser used a fresh profile, ordinary cross-origin fetch with credentials omitted, eight concurrent requests for packed layouts and the stated concurrency for individual files, and no retries. The harness compared every returned value with a SHA-256 hash generated independently from the original fixture. The timer includes connection setup, body reads, unpacking and verification. It excludes browser startup and loading the local list of expected keys and hashes.

| Same 10,000 values, one repository | HTTP requests | Response body MB | First verified value | All values verified |
|---|---:|---:|---:|---:|
| One raw file per key, concurrency 8 | 10,000 | 36.35 | 0.25 s | 118.92 s |
| One raw file per key, concurrency 24 | 10,000 | 36.35 | 0.19 s | 46.03 s |
| One raw file per key, concurrency 128 | 10,000 | 36.35 | 0.22 s | 14.13 s |
| One raw file per key, concurrency 512 | 10,000 | 36.35 | 0.17 s | 13.67 s |
| One manifest and 256 raw blocks | 257 | 36.56 | 0.38 s | 4.02 s |
| One range index and 32 ranges within a snapshot | 33 | 36.53 | 0.61–0.66 s | 2.89–3.08 s |
| One raw snapshot | 1 | 36.53 | 1.93–2.21 s | 2.03–2.31 s |

All transfers used HTTP/2. Every individual file GET and every block GET in the dense run reported an edge cache MISS. The index and ranges returned one HTTP 200 and 32 HTTP 206 responses. The range and whole-snapshot trials were repeated in reverse order on a second commit URL. Each range run had 28 reported CDN hits. Each whole-snapshot run reported a miss. The snapshot reader buffers the whole response, so its first-result time is specific to this reader. A streaming parser could emit earlier. The layouts used preselected commit URLs, so add the cost of discovering a current revision if your protocol requires that lookup.

The individual runs averaged 84 and 217 verified objects per second at concurrency 8 and 24. All 10,000 responses at concurrency 24 were HTTP 200 and reported an edge MISS at a fresh commit URL. Increasing concurrency improved throughput by 2.58× in this test and can increase the risk of throttling. The 256 blocks saved a factor of 29.6 in elapsed time relative to loose files at concurrency 8 on this connection. The averages depend on value size, latency and bandwidth. At 100 Mbit/s, 10,000 values close to 32 KiB would require about 26 seconds of payload transfer alone.

### What happens with no concurrency limit?

Signed-out Chromium 151 launched all 10,000 individual fetches in 0.37 s, each from the same public repository. Only 1,350 values verified. The other 8,650 fetches failed with Chromium's `net::ERR_INSUFFICIENT_RESOURCES`. All promises settled in 2.65 s and no request returned HTTP 403 or 429. This run has no time to completion for the full dataset.

At 128 pending fetches the full query finished in 14.13 s. At 512 it finished in 13.67 s. The first 1,000 verified in 1.97 s and 1.27 s respectively. Both runs used new browser profiles and different commit URLs for the same bytes. Both reported 10,000 HTTP 200s, 10,000 CDN misses, one HTTP/2 connection, and a peak of 100 overlapping successful transfers measured from send start to finished loading. This trace measures the tested connection. It does not establish a universal browser concurrency limit. The additional queue depth saved 0.46 s in one pair of trials.

**Sparse reads change the answer.** A fresh browser requested the same 100 keys using both representations, each at a previously unused commit URL. Those 100 keys touched 86 blocks. Loose files took 1.53 s and 0.364 MB. The manifest plus 86 blocks took 1.67 s and 13.18 MB. All returned values passed the same checks and every GET in that pair reported an edge MISS. A third layout indexed every key and byte offset in 220 kB, then merged nearby requested byte ranges. Its 100-key lookup took 3.44 s, 87 requests and 0.585 MB including the index. It avoids the second copy of all object bodies and most of the overfetch, but did not beat loose files for latency.

## Anonymous access, batching and rate limits

| Mechanism | Observation | Implication |
|---|---|---|
| Raw file GET | 10,000 HTTP 200s on one public repository, no REST quota headers, CORS allowed | Works in a signed-out web app. GitHub explicitly applies limits to anonymous raw downloads and publishes no numeric allowance in its [rate-limit announcement](https://github.blog/changelog/2025-05-08-updated-rate-limits-for-unauthenticated-requests/). One successful run establishes no sustainable rate. |
| REST blob GET | The anonymous response advertised a 60-request core limit | A per-key REST design fails this workload. The allowance is shared per originating IP across repositories. Ordinary authenticated users generally get 5,000 requests/hour. See [REST limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). |
| REST recursive tree | One response returned all 10,000 expected paths, sizes and Git blob IDs in 0.57 s, 0.61 MB compressed, no truncation | Useful for membership or export at a known revision. It cannot supply missing value bytes. If another source supplies the candidate bytes, a client could hash and compare them against the actor's current tree. Handle [tree truncation](https://docs.github.com/en/rest/git/trees#get-a-tree). |
| Git protocol v2 | One anonymous upload-pack POST with 10,000 known blob IDs fetched 36.51 MB in 4.87 s. Local pack indexing and independent checks brought it to 5.29 s | Arbitrary within-repo binary batches really work on a server or native client. The IDs must already be known or resolved from paths. The response had no CORS grant and a browser preflight got HTTP 405. A successful blob fetch alone also cannot prove current membership. See the [Git protocol](https://git-scm.com/docs/gitprotocol-v2). |
| Repository archive | A public Julia registry archive with 14,983 small package records downloaded in 3.22 s. Scanning it and hashing the package records took another 1.52 s. This is a separate, highly compressible text fixture | One archive per repository, including unwanted files. The CORS header permitted only GitHub's render origin. Direct raw snapshot files worked from our browser origin. |
| GraphQL | Anonymous call returned HTTP 403 and quota zero. One authenticated query read blob metadata from two different owners in one HTTP request. The text file had readable content. The 512-byte random binary file had `isBinary: true` and `text: null` | Aliases can combine owners for authenticated readers. They do not deliver arbitrary binary values via [Blob.text](https://docs.github.com/en/graphql/reference/git#blob). Storing base64 text changes that tradeoff but adds expansion and still requires authentication. |

**Different owners.** Two sets of 128 distinct raw files, one from a single owner and the other split across two owners, both succeeded anonymously over one HTTP/2 connection per set. The runs took 6.50 and 6.48 seconds with a deliberate 20-starts-per-second cap. These times primarily reflect the cap. A separate sample queried 32 public Julia package repositories with 32 distinct owners in 0.735 s. Thirty-one package descriptors contained the expected registry UUID and one path returned 404. Each needed a separate GET. Neither HTTP connection reuse nor changing owners creates one cross-repo raw request. We did not measure a query spread across 10,000 real repositories.

## Can GitHub batch one read per repository?

Yes for an authenticated GraphQL caller that wants text or blob IDs. We tested real repositories using one aliased repository field per owner and one `object(expression: "HEAD:Project.toml")` selection per field. The same package UUIDs from a pinned registry were checked independently. For GraphQL we additionally recomputed the Git blob ID from each returned file.

| Distinct owners, one path each | One authenticated GraphQL call | Anonymous raw GETs at concurrency 8 | Verified / absent |
|---|---:|---:|---:|
| 32 | 2.34 s | 0.735 s | 31 / 1 |
| 128 | 9.26 s | 2.15 s | 125 / 3 |

Both GraphQL requests reported one primary rate-limit point. The 128-owner raw sample reported 31 edge hits and 97 misses. The 32-owner sample was all misses. These are single trials of small text files using the GitHub CLI for GraphQL and Node HTTP/2 for raw reads. The results do not predict a reliable 10,000-owner latency. GitHub also imposes [GraphQL resource, time and secondary limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api).

For the binary workaround we published 128 base64 text files and fetched them, plus a second owner's text file, in **one authenticated GraphQL request**. It took 5.88 s including decoding and SHA-256 verification. The 440,320 bytes of original payload produced 590,266 bytes of decoded JSON response. The 128 encoded files resided in a single repo. These two tests establish the cross-owner and binary-encoding properties separately.

For a cold query across thousands of independent repos, the practical choices are bounded parallel raw reads with progressive delivery, or moving verification work ahead of the query. An optional relay can cache bytes and track the current key-to-digest mappings for participating repos using GitHub change notifications plus reconciliation. End users can then query the relay without GitHub credentials. This introduces a trust or freshness decision. An alternative would have writers publish signed, expiring membership proofs alongside the cached payloads. That defines a bounded stale interval after deletion. If each independent repo must attest its state at query time, batching the client-to-relay hop cannot eliminate all the upstream work.

## Writes, refresh and privacy

* The first authenticated Git push published all 10,000 files and their 256 duplicate block representations in 7.57 s. The raw snapshot and its range index were added in a second 6.28 s push. These timings are for pushes and exclude local file generation and committing.
* A browser-compatible GitHub GraphQL mutation, exercised through the authenticated CLI, added 64 independent 2 KiB binary files in one commit in 2.20 s. A second mutation deleted all 64 in 2.15 s. Each supplied the expected branch head. This makes it possible to flush buffered writes atomically within one repo. Concurrent writers need to handle head conflicts. GitHub [recommends at most six pushes per minute per repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits).
* We warmed a branch URL, deleted its file, and read it again. The ordinary branch request returned 404. The following request with a `Cache-Control: no-cache` header returned the original bytes with HTTP 200 and an edge HIT. The old pinned commit returned 200 and the new pinned commit returned 404. Raw successes advertised `max-age=300`. This is an observed inconsistency, not a fixed delay or an assertion that the header caused it. Distinguish byte integrity from proof that a key still exists at the actor's current revision.
* An anonymous reader can list a public Git tree and discover keys. Plaintext block headers are also enumerable. Old commits retain removed bytes. A token-gated `export`, secret random keys and physical erasure cannot be assumed on a public repository. Encrypt private values before publishing, and decide separately whether metadata disclosure and retrievable history are acceptable.

## jsDelivr versus GitHub raw

On December 11, signed-out Chromium 151 fetched the same 10,000 individual binary files through both hosts at 128 concurrent reads. All four complete runs verified the SHA-256 of every file on the first pass, totaling 36.352 MB per run. Each run started with a fresh browser profile on the same network. The dedicated [fixture revision](https://github.com/sportdeath/graffiti-bucket-experiment-20261210/tree/65e7dd0572c752a8a6fb2527bba3212bb0c4e694) contains the exact Git blob IDs used in the original experiment.

| CDN and cache state | First 1,000 verified | All 10,000 verified | Negotiated protocol |
|---|---:|---:|---|
| GitHub raw, 10,000 misses | 1.71 s | 15.92 s | 10,000 HTTP/2 |
| jsDelivr, 9,615 double misses | 3.38 s | 52.91 s | 9,871 HTTP/3, 129 HTTP/2 |
| jsDelivr, immediate repeat | 0.74 s | 5.68 s | 9,865 HTTP/3, 135 HTTP/2 |
| GitHub raw, repeat | 0.68 s | 5.85 s | 10,000 HTTP/2 |

Every jsDelivr response advertised HTTP/3 with an `Alt-Svc` header. Chromium negotiated the protocol with its defaults. jsDelivr used two connections in each full run and GitHub raw used one. On the jsDelivr repeat all 10,000 responses carried `X-Cache: MISS, HIT`. GitHub raw reported `HIT` on all 10,000 repeat responses. The 0.17 s difference between those two single runs is small relative to the change after filling the caches. These timings measure the entire CDN read path and local verification together.

The original repository revision included several extra copies of the data. During an initial trial jsDelivr returned HTTP 403 with a message identifying its 50 MB package limit, after 567 objects verified. We published a separate revision containing just the loose files and a README. An initial probe of that revision verified 259 objects before a transient HTTP 404 reported that the commit could not be fetched. The exact file subsequently returned HTTP 200. Those probes account for some previously accessed jsDelivr URLs. In the first complete run, 385 responses reported a hit at one cache layer and 9,615 reported misses at both. The harness stopped on 403/429. Its optional retry for transient errors was unused in the complete runs. The [raw measurements](bench/results.json) include both probes.

## Combining reads from different repository owners

In signed-out Chromium, one jsDelivr `/combine/` GET returned 16 package manifests from 16 distinct GitHub owners over HTTP/3. All 36,409 input bytes appeared in order with two extra newline bytes between files. The first combined read took 3.875 s after the individual controls had been fetched. In fresh browser contexts, repeating the same bundle took 88 ms and repeating the 16 individual reads concurrently took 161 ms. These are single trials with a reused set of files. A different selection or order produces a different bundle URL.

| Cross-owner case | Observed result |
|---|---|
| Two raw binary objects | Both individual files were readable (512 and 648 bytes). The combined response returned HTTP 200 and 1,711 bytes. Neither original byte string survived. The output exactly matched decoding each file as UTF-8, replacing invalid sequences, inserting a blank line and re-encoding. |
| A base64 Graffiti fixture and an unrelated owner's text file | Decoding the fixture from the combined response recovered all 512 bytes with the expected SHA-256. |
| Two independently owned base64-armored certificate fixtures | Both decoded certificates matched their individual-byte hashes. |
| One existing JavaScript file and one missing file | HTTP 404 for the combined request, with the missing path identified. The valid member's contents were absent. |

Using the benchmark's full commit SHA and storage-key paths, one request verified 32 base64 objects from a small single-repository fixture at a URL length of 4,384 bytes. A 64-file URL was 8,736 bytes. Chromium reported a fetch error and an HTTP/3 request to the exact URL returned HTTP 414. For mixed-owner reads the URL-length budget depends on the actual repository names, revisions and paths. Single-line base64 records with independent digest checks allow a client to recover arbitrary bytes. Missing members require separate handling. jsDelivr restricts general-purpose file hosting and high-volume scraping of infrequently accessed content across repos. See the [service terms](https://www.jsdelivr.com/terms) and [combine documentation](https://www.jsdelivr.com/documentation).

The earlier 403 occurred at a revision whose files totaled 110.32 MB, including 36.35 MB of individual objects, 36.53 MB in blocks, and a 36.53 MB snapshot. The server explicitly cited a 50 MB package limit on that request. The individual-file revision totaled 36.352 MB, including its README, and reused the same object subtree. The subsequent 404 said the CDN could not fetch the commit. The same URL later returned the correct 2,048 bytes. We could verify the bytes, but could not determine the internal cause of that transient response.

[Individual checks, timings, and status codes](bench/combine-results.json)

## How quickly does a deleted key disappear?

Two synthetic keys were deleted together in a small branch. Before the deletion, signed-out Chromium read one key by branch name, by commit SHA, and in a combined response. The second key was left unread on jsDelivr. After the push, fresh browser contexts checked the same URLs at approximately 0, 20 and 65 seconds. Times are when our client received a response, measured from immediately after the push returned.

| Read | First check after push | Check after 65 seconds |
|---|---|---|
| GitHub Contents API, previously read path on branch | 404 at 1.20 s | 404 |
| jsDelivr branch URL, previously read path | 200 with deleted bytes | 200 with deleted bytes |
| Same branch URL with browser fetch cache mode `no-cache` | 200 with deleted bytes | 200 with deleted bytes |
| Previously fetched jsDelivr combine URL | 200 including deleted bytes | 200 including deleted bytes |
| jsDelivr branch URL for the other, previously unread key | 404 at 1.70 s | 404 |
| jsDelivr URL pinned to the commit before deletion | 200 with original bytes | 200 with original bytes |
| jsDelivr URL pinned to the deletion commit | 404 at 2.13 s | 404 |

GitHub's branch ref returned the deletion commit at 1.09 s. Its successful, untruncated tree contained only the surviving control file. jsDelivr served the updated control file at the new commit, confirming that revision was reachable. The GitHub ref response advertised a 60-second cache lifetime, so this single observation gives no universal propagation bound.

The jsDelivr branch and combined responses advertised 12 hours of shared-cache freshness and seven days of browser-cache freshness. The old commit advertised one year and `immutable`. The 65-second check was the final observation. jsDelivr documents permanent storage for pinned files. For a fast deletion check, get the actor's current repository revision and confirm that the key is absent from its complete Git tree. Use jsDelivr to retrieve payloads by immutable revision. A CDN error while resolving a commit leaves the key's status unknown. [Caching documentation](https://github.com/jsdelivr/jsdelivr#caching) and [recorded responses](bench/deletion-visibility-results.json).

The 50 MB package error can coexist with successful individual file reads at a much larger revision. The exact 2,048-byte file that previously returned a size-limit 403 later matched its original hash at the same 110.32 MB revision, while the revision's flat file listing returned the 50 MB error. Separate attempts to list the 36.35 MB revision timed out at 18 and 45 seconds. Our earlier browser run verified all 10,000 individual files at that smaller revision. A maintainer describes a file-by-file fetch path and a whole-package fallback. jsDelivr's public data API specifies a 50 MB limit for listing GitHub packages. [Maintainer explanation](https://github.com/jsdelivr/jsdelivr/issues/18294) and [data API restrictions](https://github.com/jsdelivr/data.jsdelivr.com#restrictions).

## What to borrow from Mavo

[Mavo's GitHub backend](https://github.com/mavoweb/mavo/blob/main/src/backend.github.js) defaults to a serialized file per app and uses a raw GET with a timestamp for ordinary logged-out reads. It saves via the authenticated repository Contents API and supplies the existing file SHA on update. Its upload helper can return a Pages URL or fall back to a jsDelivr URL. Gathering records into one file is the useful precedent for small buckets. For content-addressed blocks, stable URLs preserve cache reuse. A fresh timestamp on every immutable read would discard that benefit.

## Suggested Graffiti adapter

1. **Keep the per-key interface.** Group outstanding `get` calls by repository and requested key prefix. Share in-flight block reads, satisfy each caller separately and verify each returned value. Cap both the transport unit and the individual value before accepting it.
2. **Adapt the unit to the query.** Small public buckets can fit in one snapshot. Large buckets can split by storage-key prefix, with a small versioned manifest mapping each prefix to an immutable block. In this fixture the 256 blocks held about 39 objects each, averaging 143 kB and ranging from 46 to 260 kB. Split a growing prefix further. Choose a block if enough requested or cached keys share it. For sparse selections, loose files or an exact byte range from a trusted offset index save bandwidth. Keeping both loose and packed copies has an explicit storage and write cost.
3. **Budget one independent source of current state per repository.** Ten thousand keys from one author can share a snapshot. One key from each of 10,000 independent repositories still has 10,000 origins of authority even though all their raw URLs share a host. To reduce client round trips across repositories, use an optional relay or a materialized aggregate. It needs an explicit way to verify each actor's current membership and freshness. A signature or a pinned old revision alone does not prevent replay.
4. **Make freshness a product choice.** Immutable blocks are excellent for payload caching. A mutable manifest controls membership and deletion. For a strict refresh, resolve a suitably fresh authoritative revision first and read against it. One anonymous REST head lookup per repo can itself exhaust the quota in a many-actor query. If temporary staleness or public history is unacceptable, keep the existing bucket for that use case.

GitHub's own [repository guidance](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits) recommends storing programmatically generated files in object storage. These measurements support an optional public, read-heavy adapter. They do not establish GitHub as a general-purpose high-throughput backend.
