# Reproducing the storage experiments

The browser comparisons use a local list of requested keys and independently generated SHA-256 digests. The returned data comes from public GitHub, with credentials omitted. No test depends on running Graffiti. See the [report](../README.md) and [recorded measurements](results.json).

## Run the read-only browser comparisons

Use Python 3.11 or later, Node 22 or later, and Playwright. The reported test used Node 24.7.0, Python 3.14.7, Playwright 1.62.1, and Chromium headless shell 151 on macOS. The browser opened a loopback page with a fresh profile for each row. Nothing is uploaded by these commands.

From this directory, install the test dependency and generate the expected values.

```sh
npm install
npx playwright install chromium
WORK=$(mktemp -d)
python3 make-fixture.py "$WORK" --oracle-only
ORACLE="$WORK/synthetic.json"
BASE=1851ccbf412a16c1b73bb01a16cba99b14baeb66
SNAP=18ed1f48ebc7b2d9e16e64657562a2979c071c03
INDEX=1c7a7fb49385130f707f109988f602f71e768ad7
```

Each line below is an independent experiment. The individual-file dense run makes 10,000 requests. Use 100 instead of 10000 for a smaller sample. The browser reader stops scheduling new work when it encounters an error.

```sh
node chrome-read.mjs "$ORACLE" loose    8 10000 0 "$BASE"
node chrome-read.mjs "$ORACLE" loose   24 10000 0 d2670e990fecec2fc645b4b07372e6270a9a2352
node chrome-read.mjs "$ORACLE" blocks   8 10000 0 "$BASE"
node chrome-read.mjs "$ORACLE" snapshot 8 10000 0 "$SNAP"
node chrome-read.mjs "$ORACLE" ranges   8 10000 0 "$SNAP"
node chrome-read.mjs "$ORACLE" indexed  8   100 0 "$INDEX"
```

The arguments select the oracle, layout, concurrency, number of requested keys, minimum time in milliseconds between request starts, and Git revision. A zero gap leaves concurrency as the bound. The browser records its first verified value and last verification, HTTP status codes, body bytes consumed, HTTP protocol, and CDN cache headers exposed by its developer tools. Public source availability, edge cache state and network bandwidth can change on later runs. The local oracle represents keys and expected digests available at the start of the experiment. Its contents do not stand in for remote object bodies.

For the arbitrary subset test outside a browser, run the following read-only command with Git and curl installed. The Git request needs the repository and a list of known blob IDs. The test uses an empty temporary Git object store and checks the response against the original value digests.

```sh
python3 git-pack.py "$ORACLE" 10000
```

## Individual-file concurrency

The follow-up uses one complete 10,000-key query per invocation. Pass `all` to issue every fetch immediately or a number for the maximum number of read-and-verify tasks outstanding. Chromium runs with its default networking behavior. There are no retries. An HTTP 403 or 429 cancels the outstanding query. The trace includes counts of browser network errors, verified milestones and overlapping completed HTTP transfers. The 180-second deadline did not trigger.

```sh
node chrome-concurrency.mjs "$ORACLE" 7613983f3f1ee4b5dd568deace808f6bde5fd58e all
node chrome-concurrency.mjs "$ORACLE" 1c7a7fb49385130f707f109988f602f71e768ad7 128
node chrome-concurrency.mjs "$ORACLE" cbd119dcdf2ef2dfcc4bf51dfbddfbc51f6b9918 512
```

## Layouts

* `objects/ab/<key>.bin` contains one value. The first key byte chooses the directory.
* `manifest.json` maps the 256 possible first bytes to the SHA-256 and size of each block. Each block contains repeated 16-byte key, 2-byte big-endian length, and binary value. The packed data has an 18-byte overhead per object.
* `snapshot.bin` concatenates blocks in first-byte order. The 32 entries of `ranges.json` group eight adjacent prefixes with inclusive byte offsets and a SHA-256 digest. The browser rejects a full-file HTTP 200 when requesting a range.
* `offsets.bin` has one 22-byte entry per object, holding the 16-byte key, 4-byte record offset and 2-byte value length. The indexed reader joins adjacent requested ranges when the gap costs at most 8 KiB and the combined read stays within 256 KiB. It verifies the individual records against the oracle.
* To regenerate the data, run `make-fixture.py` on a fresh directory without the oracle-only flag. Then run `make-snapshot.py` and `make-offsets.py` on the generated fixture directory. These commands create local files only. The deterministic keys are for repeatability and are unsuitable as secret capabilities.

## Public repository comparisons

The public archive experiment used fixed revisions. The following commands populate the same input to the read-only samplers.

```sh
printf '%s' 5cdd86bc19595051f491c4eecc480616739a0587 > "$WORK/julia-sha"
printf '%s' 34e7fdd2349595fbbdfa2fb4958a1bd2fb0d9303 > "$WORK/ignore-sha"
curl -qfsS "https://codeload.github.com/JuliaRegistries/General/tar.gz/$(cat "$WORK/julia-sha")" -o "$WORK/julia.tar.gz"
curl -qfsS "https://codeload.github.com/github/gitignore/tar.gz/$(cat "$WORK/ignore-sha")" -o "$WORK/ignore.tar.gz"
python3 public-fixture.py "$WORK"
node raw-read.mjs "$WORK/public-same.json" 8 128 50
node raw-read.mjs "$WORK/public-mixed.json" 8 128 50
python3 git-pack.py "$WORK/public-10k.json" 10000
node many-owners.mjs owners-sample.json
```

The 32-owner sample uses package repository URLs and expected UUIDs from the Julia registry. Since the descriptor is read from each repository's live HEAD, current results can differ.

## Authenticated cross-owner GraphQL reads

After downloading the pinned registry archive as above, use a signed-in GitHub CLI. These three API calls only read public data.

```sh
python3 sample-owners.py "$WORK/julia.tar.gz" 128 > "$WORK/owners128.json"
python3 graphql-owners.py "$WORK/owners128.json" 32
python3 graphql-owners.py "$WORK/owners128.json" 128
python3 graphql-encoded.py "$ORACLE"
node many-owners.mjs "$WORK/owners128.json"
```

## Write test

`write-probe.py` is the only benchmark script that changes GitHub. It is separate from all read tests and requires an authenticated CLI with write access. It accepts only this disposable repository and an explicit write flag. It makes a compare-and-swap commit adding 64 new random 2 KiB files, warms one public branch URL, commits their deletion, and probes both revisions. Deleted test bytes remain in Git history.

## Comparing jsDelivr with GitHub raw

Generate the oracle as above. Use the individual-file revision to keep the total payload within the package limit. Run each line once for a first visit. Run the two lines in reverse order for a repeat visit with CDN caches populated. Each invocation creates its own signed-out Chromium profile. The protocol counts come from each response's Chrome DevTools Protocol record.

```sh
REF=65e7dd0572c752a8a6fb2527bba3212bb0c4e694
node cdn-compare.mjs "$ORACLE" raw "$REF" 10000 128
node cdn-compare.mjs "$ORACLE" jsdelivr "$REF" 10000 128 retry-transient
```

The first file is checked before the remaining requests begin. The reader hashes each value and records completion milestones. By default it stops on the first failure. With `retry-transient`, isolated HTTP 404 and server-error responses are recorded for one retry after the first pass. HTTP 403 or 429 cancels the query in either mode.

## Cross-owner combined reads

`combine-probe.mjs` reads each control as bytes and tests the corresponding jsDelivr combine URL in signed-out Chromium. `combine-scale.mjs` compares the same 16-owner bundle to concurrent individual reads, then tests URL lengths with the small base64 fixture. Both scripts read public files. The second script uses the oracle generated above.

```sh
node combine-probe.mjs > "$WORK/combine-verified.jsonl"
node combine-scale.mjs "$ORACLE" "$WORK/combine-verified.jsonl"
```

The [recorded results](combine-results.json) include a direct HTTP/3 check of the URL for which Chromium surfaced a generic fetch error.
