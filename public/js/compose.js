(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Compose = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  // Um quadro como grade de indices da paleta; -1 e transparente.
  function gridOf(art, name, frameIndex) {
    var sprite = art.sprites[name];
    if (!sprite) throw new Error('sprite desconhecido: ' + name);
    var frame = sprite.frames[frameIndex || 0];
    var cells = new Array(frame.w * frame.h);
    for (var i = 0; i < frame.cells.length; i++) {
      var global = sprite.keys[frame.cells.charCodeAt(i) - art.cellChar];
      cells[i] = global === art.transparent ? -1 : global;
    }
    return { w: frame.w, h: frame.h, cells: cells, marks: frame.marks };
  }

  function opaqueTop(grid) {
    for (var y = 0; y < grid.h; y++) {
      for (var x = 0; x < grid.w; x++) {
        if (grid.cells[y * grid.w + x] >= 0) return y;
      }
    }
    return grid.h;
  }

  function headMark(grid) {
    for (var name in grid.marks) {
      if (name.indexOf('head.') === 0) return { view: name.slice(5), x: grid.marks[name][0], y: grid.marks[name][1] };
    }
    return null;
  }

  function lay(out, grid, dx, dy) {
    for (var y = 0; y < grid.h; y++) {
      for (var x = 0; x < grid.w; x++) {
        var c = grid.cells[y * grid.w + x];
        if (c < 0) continue;
        var tx = x + dx, ty = y + dy;
        if (tx >= 0 && ty >= 0 && tx < out.w && ty < out.h) out.cells[ty * out.w + tx] = c;
      }
    }
  }

  // Espelha a grade montada no eixo vertical. O espelho e por ultimo, depois do
  // cabelo e do contorno, porque a arte da pack so tem perfil para leste: virado
  // antes, o cabelo de lado (a franja na cara e a cabeleira atras) iria para o lado
  // errado da cabeca. Espelhada a grade inteira, franja e cabeleira viram junto.
  function mirror(grid) {
    for (var y = 0; y < grid.h; y++) {
      for (var x = 0; x < grid.w >> 1; x++) {
        var a = y * grid.w + x, b = y * grid.w + (grid.w - 1 - x);
        var t = grid.cells[a];
        grid.cells[a] = grid.cells[b];
        grid.cells[b] = t;
      }
    }
  }

  // Um quadro de personagem vestido: a camada de tras do cabelo, o corpo, a
  // camada da frente e uma linha de contorno em volta de tudo (como o pixtuoid
  // faz em character/hair.rs). `rise` e quantas linhas o boneco sobe acima do
  // quadro original.
  function dress(art, options) {
    var body = gridOf(art, options.sprite, options.frame);
    var head = headMark(body);
    if (!head) return { w: body.w, h: body.h, cells: body.cells, rise: 0, top: opaqueTop(body) };

    var behind = null, over = null;
    var style = options.style && art.hairstyles[options.style];
    var layers = style && style[head.view];
    if (layers) {
      if (layers.behind) behind = gridOf(art, layers.behind, 0);
      if (layers.over) over = gridOf(art, layers.over, 0);
    }

    // Cada camada se ancora pela propria marca de cabeca (mark on mark, como o
    // hair.rs faz). Atrás e frente sao independentes: muitos estilos so tem a
    // camada de cima, e se ela cair no lugar da de tras o corpo pinta por cima do
    // cabelo — e e ai que a nuca fica careca de costas.
    function anchored(grid) {
      if (!grid) return null;
      var mark = headMark(grid);
      if (!mark) throw new Error('camada de cabelo sem marca de cabeca');
      return { grid: grid, dx: head.x - mark.x, dy: head.y - mark.y };
    }
    var back = anchored(behind), front = anchored(over);

    var crest = opaqueTop(body);
    [back, front].forEach(function (p) {
      if (p) crest = Math.min(crest, p.dy + opaqueTop(p.grid));
    });
    var rise = Math.max(0, 1 - crest);

    var out = { w: body.w, h: body.h + rise, cells: [], rise: rise, top: crest + rise };
    for (var i = 0; i < out.w * out.h; i++) out.cells.push(-1);

    if (back) lay(out, back.grid, back.dx, back.dy + rise);
    lay(out, body, 0, rise);
    if (front) lay(out, front.grid, front.dx, front.dy + rise);

    function opaque(x, y) {
      return x >= 0 && y >= 0 && x < out.w && y < out.h && out.cells[y * out.w + x] >= 0;
    }

    var line = art.outline;
    var edge = [];
    for (var y = 0; y < out.h; y++) {
      for (var x = 0; x < out.w; x++) {
        if (opaque(x, y)) continue;
        for (var s = 0; s < 4; s++) {
          if (opaque(x + SIDES[s][0], y + SIDES[s][1])) { edge.push(y * out.w + x); break; }
        }
      }
    }
    for (var e = 0; e < edge.length; e++) out.cells[edge[e]] = line;

    // Um vao de um pixel que a linha fecha dos quatro lados vira linha tambem.
    var holes = [];
    for (var hy = 0; hy < out.h; hy++) {
      for (var hx = 0; hx < out.w; hx++) {
        if (opaque(hx, hy)) continue;
        var closed = true;
        for (var hs = 0; hs < 4; hs++) {
          if (!opaque(hx + SIDES[hs][0], hy + SIDES[hs][1])) { closed = false; break; }
        }
        if (closed) holes.push(hy * out.w + hx);
      }
    }
    for (var h = 0; h < holes.length; h++) out.cells[holes[h]] = line;

    if (options.flip) mirror(out);

    return out;
  }

  return { gridOf: gridOf, dress: dress, mirror: mirror };
}));
