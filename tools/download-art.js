// Baixa do GitHub a arte do pixtuoid que o escritorio usa: os sprites @4x (os
// que servem para 1024x768) e os icones 1x. So arquivos de texto, nada e instalado.
'use strict';

var https = require('https');
var fs = require('fs');
var path = require('path');

var API = 'https://api.github.com/repos/pixtuoid/pixtuoid/contents/crates/pixtuoid-scene/sprites/default';
var DEST = path.join(__dirname, '..', 'referencias', 'pixtuoid', 'sprites-default');
var CONCURRENCY = 8;

function get(url, callback) {
  https.get(url, { headers: { 'User-Agent': 'escritorio-pixel' } }, function (res) {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      return get(res.headers.location, callback);
    }
    var chunks = [];
    res.on('data', function (c) { chunks.push(c); });
    res.on('end', function () { callback(null, Buffer.concat(chunks), res.statusCode); });
  }).on('error', callback);
}

function wanted(name) {
  return name.indexOf('@4x') >= 0 || name.indexOf('icon_') === 0;
}

get(API, function (err, body, status) {
  if (err) throw err;
  if (status !== 200) throw new Error('GitHub respondeu ' + status + ': ' + body.toString());

  var files = JSON.parse(body.toString()).filter(function (f) { return wanted(f.name); });
  fs.mkdirSync(DEST, { recursive: true });

  var done = 0;
  var failed = [];
  var next = 0;

  function worker() {
    if (next >= files.length) return;
    var file = files[next++];
    get(file.download_url, function (err2, data, status2) {
      if (err2 || status2 !== 200) {
        failed.push(file.name);
      } else {
        fs.writeFileSync(path.join(DEST, file.name), data);
        done++;
      }
      if (done + failed.length === files.length) {
        console.log('Baixados: ' + done + ' de ' + files.length + ' em ' + DEST);
        if (failed.length) console.log('Falharam: ' + failed.join(', '));
      } else {
        worker();
      }
    });
  }

  for (var i = 0; i < CONCURRENCY; i++) worker();
});
