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
console.log('PASS CloudFront navigation, strict remote/assets, private paths and the www redirect');
