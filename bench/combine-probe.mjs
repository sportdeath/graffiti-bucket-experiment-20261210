import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const cdn = 'https://cdn.jsdelivr.net/';
const scriptPaths = [
  'gh/sindresorhus/escape-string-regexp@v5.0.0/index.js',
  'gh/feross/is-buffer@v2.0.5/index.js',
];
const cases = [
  { name: 'JavaScript', paths: scriptPaths, markers: ['escapeStringRegexp', 'isBuffer'] },
  { name: 'JSON', paths: scriptPaths.map(path => path.replace('index.js','package.json')) },
  {
    name: 'Base64 object and independent text file',
    paths: [
      'gh/sportdeath/graffiti-bucket-experiment-20261210@d2670e990fecec2fc645b4b07372e6270a9a2352/encoded/764804d5ae8ed08da0f4004dde21f27b.txt',
      'gh/jquery/jquery@3.7.1/LICENSE.txt',
    ],
  },
  {
    name: 'Base64 certificates in two repos',
    paths: [
      'gh/nodejs/node@v22.11.0/test/fixtures/keys/agent1-cert.pem',
      'gh/openssl/openssl@openssl-3.0.15/test/certs/root-cert.pem',
    ],
  },
  {
    name: 'Binary',
    paths: [
      'gh/sportdeath/graffiti-bucket-experiment-20261210@65e7dd0572c752a8a6fb2527bba3212bb0c4e694/objects/76/764804d5ae8ed08da0f4004dde21f27b.bin',
      'gh/KhronosGroup/glTF-Sample-Models@master/2.0/Box/glTF/Box0.bin',
    ],
  },
  {
    name: 'Missing JavaScript member',
    paths: [scriptPaths[0], scriptPaths[1].replace('index.js','absent-graffiti-fixture.js')],
    markers: ['escapeStringRegexp'],
  },
];

const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Cross-owner combine test</title>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const protocols = new Map();
  cdp.on('Network.responseReceived', ({response}) => protocols.set(response.url, response.protocol));

  const jsonRefs = [
    'sindresorhus/escape-string-regexp@v5.0.0', 'feross/is-buffer@v2.0.5',
    'isaacs/inherits@v2.0.4', 'vercel/ms@2.1.3', 'chalk/ansi-regex@v6.1.0',
    'jshttp/mime-types@2.1.35', 'jquery/jquery@3.7.1', 'twbs/bootstrap@v5.3.3',
    'expressjs/express@4.21.2', 'lodash/lodash@4.17.21', 'uuidjs/uuid@v9.0.1',
    'debug-js/debug@4.3.7', 'motdotla/dotenv@v16.4.5', 'alexeyraspopov/picocolors@v1.1.1',
    'lukeed/clsx@v2.1.1', 'ai/nanoid@5.0.7', 'axios/axios@v1.7.9',
    'jashkenas/underscore@1.13.7', 'npm/node-semver@v7.6.3', 'ljharb/qs@v6.13.1',
  ];
  const observed = new Map();
  async function read(url) {
    if (observed.has(url)) return observed.get(url);
    const start = performance.now();
    const result = await page.evaluate(async url => {
      const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(25000) });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {status: response.status, mime: response.headers.get('content-type'), bytes: Array.from(bytes)};
    }, url);
    const elapsed = performance.now() - start;
    const bytes = Buffer.from(result.bytes);
    const observation = {
      status: result.status, mime: result.mime, bytes: bytes.length, ms: Math.round(elapsed),
      sha256: createHash('sha256').update(bytes).digest('hex'), protocol: protocols.get(url), body: bytes,
    };
    observed.set(url, observation);
    return observation;
  }

  const distinctOwnerPaths = [];
  for(const source of jsonRefs) {
    const path = 'gh/' + source + '/package.json';
    const entry = await read(cdn + path);
    if (entry.status === 200 && JSON.parse(entry.body.toString()).name) distinctOwnerPaths.push(path);
    if (distinctOwnerPaths.length === 16) break;
  }
  cases.push({ name: 'Distinct-owner manifests', paths: distinctOwnerPaths });
  for (const test of cases) {
    const controls = [];
    for (const path of test.paths) controls.push(await read(cdn + path));
    const url = cdn + 'combine/' + test.paths.join(',');
    const bundle = await read(url);
    const str = bundle.body.toString('utf8');
    const summary = ({body, ...metadata}) => metadata;
    const normalized = controls.map(c => Buffer.from(c.body.toString('utf8')));
    const base64Offset = bundle.body.indexOf(controls[0].body);
    const decoded = test.name.startsWith('Base64 object') && base64Offset >= 0
      ? Buffer.from(bundle.body.subarray(base64Offset, base64Offset+controls[0].bytes).toString(),'base64') : null;
    const certs = str.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || [];
    const certHashes = (blocks) => blocks.map(block => createHash('sha256').update(Buffer.from(block.replace(/-----[^-]+-----/g,''),'base64')).digest('hex'));
    const controlCerts = controls.flatMap(c => c.body.toString().match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || []);
    console.log(JSON.stringify({
      test: test.name, url, controls: controls.map(summary), bundle: summary(bundle),
      exactInputOffsets: controls.map(c => c.status === 200 ? bundle.body.indexOf(c.body) : null),
      markers: Object.fromEntries((test.markers || []).map(marker => [marker,str.includes(marker)])),
      textNormalizedInputOffsets: normalized.map(b => bundle.body.indexOf(b)),
      twoNewlineJoinAfterUtf8Decode: bundle.body.equals(Buffer.from(controls.map(c => c.body.toString('utf8')).join('\n\n'))),
      verifiedBase64Fixture: decoded ? {bytes:decoded.length,sha256:createHash('sha256').update(decoded).digest('hex')} : undefined,
      decodedCertHashes: test.name.includes('certificates') ? {individual:certHashes(controlCerts),combined:certHashes(certs)} : undefined,
      urlBytes: Buffer.byteLength(url), responseExcerpt: bundle.status !== 200 ? str.slice(0,240) : undefined,
    }));
  }
} finally {
  await browser?.close();
  server.close();
}
