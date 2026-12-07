const fs = require('fs');
const vm = require('vm');
const assert = require('assert/strict');
const path = require('path');
const context = {};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../routes.js'), 'utf8'), context);
for (const uri of ['/', '/products/sku', '/admin/users', '/auth/callback']) {
  assert.equal(context.handler({ request: { uri } }).uri, '/index.html');
}
for (const uri of ['/remotes/shop/remoteEntry.json', '/remotes/missing/', '/assets/missing.png', '/missing.js', '/federation.manifest.json']) {
  assert.equal(context.handler({ request: { uri } }).uri, uri);
}
for (const uri of ['/internal/v1/test', '/actuator/health']) {
  assert.equal(context.handler({ request: { uri } }).statusCode, 403);
}
const www = context.handler({ request: { uri: '/shop/item', headers: { host: { value: 'www.nigson.com' } }, querystring: { ref: { value: 'abc' }, tag: { value: 'a', multiValue: [{ value: 'a' }, { value: 'b' }] } } } });
assert.equal(www.statusCode, 301);
assert.equal(www.headers.location.value, 'https://nigson.com/shop/item?ref=abc&tag=a&tag=b');
assert.equal(context.handler({ request: { uri: '/', headers: { host: { value: 'www.nigson.com' } }, querystring: {} } }).headers.location.value, 'https://nigson.com/');
assert.equal(context.handler({ request: { uri: '/shop', headers: { host: { value: 'nigson.com' } }, querystring: {} } }).uri, '/index.html');
const webp = (uri, accept) => context.handler({ request: { uri, headers: accept ? { accept: { value: accept } } : {} } }).uri;
assert.equal(webp('/assets/home-hero.png', 'image/avif,image/webp,image/apng,*/*;q=0.8'), '/assets/home-hero.webp');
assert.equal(webp('/assets/partners/sumec.JPG', 'image/webp'), '/assets/partners/sumec.webp');
assert.equal(webp('/assets/home-hero.png', 'image/png,*/*'), '/assets/home-hero.png');
assert.equal(webp('/assets/home-hero.png'), '/assets/home-hero.png');
assert.equal(webp('/assets/i18n/en.json', 'image/webp'), '/assets/i18n/en.json');
console.log('PASS CloudFront navigation, strict remote/assets, private paths, the www redirect and WebP image negotiation');
