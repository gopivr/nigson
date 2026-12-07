// Offline check of the CloudFront /media viewer-request function.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const handler = new Function(fs.readFileSync(path.join(__dirname, '..', 'media.js'), 'utf8') + '\nreturn handler;')();
const run = (uri) => handler({ request: { uri, querystring: { a: { value: '1' } } } });
const key = 'stage/commerce/image/0198c2a4-1b2c-7d3e-8f90-123456789abc/1/jpg';
const ok = run('/media/' + key);
assert.strictEqual(ok.uri, '/' + key);
assert.deepStrictEqual(ok.querystring, {});
const cms = 'prod/experience/image/0198c2a4-1b2c-7d3e-8f90-123456789abc/1/webp';
assert.strictEqual(run('/media/' + cms).uri, '/' + cms);
for (const bad of ['/media/', '/media/../secret', '/media/stage/commerce/shipping_label/0198c2a4-1b2c-7d3e-8f90-123456789abc/1/pdf', '/media/local/commerce/image/x/1/jpg', '/media/stage/experience/distributor_proof/0198c2a4-1b2c-7d3e-8f90-123456789abc/1/pdf', '/media/stage/integration/image/0198c2a4-1b2c-7d3e-8f90-123456789abc/1/png', '/assets/' + key, '/other/' + key]) {
  assert.strictEqual(run(bad).statusCode, 404, bad);
}
console.log('PASS: media function maps only public Commerce and Experience media keys');
