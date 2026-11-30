// /assets/<object key> -> <object key> in the public-media bucket. Only GET/HEAD reach
// this behavior; anything that is not a Commerce public image key is refused.
function handler(event) {
  var request = event.request;
  var key = request.uri.substring('/assets/'.length);
  if (request.uri.indexOf('/assets/') !== 0 || !/^(?:dev|qa|stage|prod)\/commerce\/(?:image|brochure)\/[a-f0-9-]{36}\/[0-9]+\/(?:jpg|png|webp|pdf)$/.test(key)) {
    return { statusCode: 404, statusDescription: 'Not Found' };
  }
  request.uri = '/' + key;
  request.querystring = {};
  return request;
}
