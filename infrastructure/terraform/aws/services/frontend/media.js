// /media/<object key> -> <object key> in the public-media bucket. Only GET/HEAD reach
// this behavior; anything that is not a public Commerce or Experience (CMS)
// media key is refused.
function handler(event) {
  var request = event.request;
  var key = request.uri.substring('/media/'.length);
  if (request.uri.indexOf('/media/') !== 0 || !/^(?:dev|qa|stage|prod)\/(?:commerce|experience)\/(?:image|brochure)\/[a-f0-9-]{36}\/[0-9]+\/(?:jpg|png|webp|pdf)$/.test(key)) {
    return { statusCode: 404, statusDescription: 'Not Found' };
  }
  request.uri = '/' + key;
  request.querystring = {};
  return request;
}
