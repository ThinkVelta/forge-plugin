/* The developer's change and Velta's change to one file, drawn as one comparison. */
(function (Board) {
  "use strict";

  var h = Board.dom.h;
  var icon = Board.dom.icon;
  var count = Board.words.count;

  var SHOWN = 20;             // rows a comparison opens with
  var SPARE = 4;              // a few rows more are shown at once, never folded away for so little
  var HIDDEN = "\u{2022}".repeat(8);
  var WHO = { you: "You", velta: "Velta", both: "Both" };

  /* ---- From the served pieces to rows ---- */

  /* "at" is the line of the old text a row stands at, also for an added row, which has no line there. */
  function piece(side, whose) {
    var old = side.start_old;
    var now = side.start_new;
    return side.rows.map(function (one) {
      var row = { sign: one[0], text: one[1], who: one[0] === " " ? null : whose, at: old, old: one[0] === "+" ? null : old, now: one[0] === "-" ? null : now };
      if (one[0] !== "+") old += 1;
      if (one[0] !== "-") now += 1;
      return row;
    });
  }

  /* Puts more rows under the ones there are: no unchanged line twice, and a gap only where old lines are left out. */
  function joined(rows, more) {
    var last = rows.reduce(function (most, row) { return row.gap || row.sign === "+" ? most : Math.max(most, row.at); }, 0);
    while (more.length && more[0].sign === " " && more[0].at <= last) more = more.slice(1);
    return rows.concat(rows.length && more.length && more[0].at > last + 1 ? { gap: true } : [], more);
  }

  function pieces(sides, whose) {
    return sides.reduce(function (rows, side) { return joined(rows, piece(side, whose)); }, []);
  }

  /* One side's change by the line of the old text it stands at; null when its own pieces contradict each other. */
  function byOldLine(sides) {
    var found = { lines: new Map(), added: new Map(), shift: sides[0].start_new - sides[0].start_old };
    var sound = true;
    sides.forEach(function (side) {
      piece(side, null).forEach(function (row) {
        if (row.sign === "+") {
          found.added.set(row.at, (found.added.get(row.at) || []).concat(row));
          return;
        }
        if (found.lines.has(row.at)) sound = false;
        found.lines.set(row.at, row);
      });
    });
    return sound ? found : null;
  }

  /* The number an old line has on this side now, null once the side removed it. A line the side does not show is one it
     left alone, so it moved as far as the lines around it. */
  function numberOf(side, at) {
    var added = side.added.get(at);
    if (added) side.shift = added[added.length - 1].now + 1 - at;
    var row = side.lines.get(at);
    if (row && row.sign === "-") {
      side.shift -= 1;
      return null;
    }
    if (row) side.shift = row.now - at;
    return at + side.shift;
  }

  /* Lays both changes over the old text they share. Returns null unless every line both sides show reads the same and
     each side's lines stay in their order, since a wrong place would show the developer a change that is not there. */
  function overlay(hunk) {
    if (!hunk.yours.length || !hunk.velta.length) return null;
    var yours = byOldLine(hunk.yours);
    var velta = byOldLine(hunk.velta);
    if (!yours || !velta) return null;
    var places = new Set();
    [yours.lines, yours.added, velta.lines, velta.added].forEach(function (each) { each.forEach(function (row, at) { places.add(at); }); });
    var rows = [];
    var last = null;
    var sound = true;
    Array.from(places).sort(function (a, b) { return a - b; }).forEach(function (at) {
      if (last !== null && at > last + 1) rows.push({ gap: true });
      (yours.added.get(at) || []).forEach(function (row) { rows.push({ who: "you", sign: "+", text: row.text, at: at, yours: row.now, velta: null }); });
      (velta.added.get(at) || []).forEach(function (row) { rows.push({ who: "velta", sign: "+", text: row.text, at: at, yours: null, velta: row.now }); });
      var mine = yours.lines.get(at);
      var theirs = velta.lines.get(at);
      var yourNumber = numberOf(yours, at);
      var veltaNumber = numberOf(velta, at);
      if (!mine && !theirs) return;
      if (mine && theirs && mine.text !== theirs.text) sound = false;
      var goneYours = Boolean(mine) && mine.sign === "-";
      var goneVelta = Boolean(theirs) && theirs.sign === "-";
      rows.push({
        who: goneYours && goneVelta ? "both" : goneYours ? "you" : goneVelta ? "velta" : null, sign: goneYours || goneVelta ? "-" : " ",
        text: (mine || theirs).text, at: at, yours: yourNumber, velta: veltaNumber
      });
      last = at;
    });
    rows = pairUp(rows);
    return sound && rising(rows, "yours") && rising(rows, "velta") ? rows : null;
  }

  function rising(rows, side) {
    var last = 0;
    return rows.every(function (row) {
      if (typeof row[side] !== "number") return true;
      var after = row[side] > last;
      last = row[side];
      return after;
    });
  }

  /* The developer's own file against Velta's: a "-" row is theirs, a "+" row is Velta's. */
  function replaced(sides) {
    return pairInOrder(pieces(sides, null).map(function (row) {
      if (row.gap) return row;
      return { who: row.sign === "-" ? "you" : row.sign === "+" ? "velta" : null, sign: row.sign, text: row.text, at: row.at, yours: row.old, velta: row.now };
    }));
  }

  /* Puts a rewritten line right under the line it replaces, so one place reads as one place: was, yours, Velta's. */
  function pairUp(rows) {
    var out = [];
    var n = 0;
    while (n < rows.length) {
      if (rows[n].sign !== "-") {
        out.push(rows[n]);
        n += 1;
        continue;
      }
      var gone = [];
      var put = { you: [], velta: [] };
      while (n < rows.length && rows[n].sign === "-") { gone.push(rows[n]); n += 1; }
      while (n < rows.length && rows[n].sign === "+") { put[rows[n].who].push(rows[n]); n += 1; }
      out = out.concat(weave(gone, put));
    }
    return out;
  }

  function weave(gone, put) {
    var after = gone.map(function () { return []; });
    /* The new form of a line stands right under it, and what the other side only added comes after. */
    var rewrote = gone.some(function (row) { return row.who !== "velta"; });
    (rewrote ? ["you", "velta"] : ["velta", "you"]).forEach(function (who) {
      /* Only the lines this side removed last: past one it kept, a new line would stand above it. */
      var from = gone.length;
      while (from > 0 && (gone[from - 1].who === who || gone[from - 1].who === "both")) from -= 1;
      var even = gone.length - from === put[who].length;
      put[who].forEach(function (row, n) {
        after[even ? from + n : gone.length - 1].push(row);
        if (even) markWords(gone[from + n], row);
      });
    });
    var out = [];
    gone.forEach(function (row, at) { out = out.concat(row, after[at]); });
    return out;
  }

  /* Marks the changed words of each run where as many lines come as go. */
  function pairInOrder(rows) {
    var n = 0;
    while (n < rows.length) {
      var from = n;
      while (n < rows.length && rows[n].sign === "-") n += 1;
      var middle = n;
      while (n < rows.length && rows[n].sign === "+") n += 1;
      if (n - middle === middle - from) for (var k = 0; k < middle - from; k += 1) markWords(rows[from + k], rows[middle + k]);
      if (n === from) n += 1;
    }
    return rows;
  }

  /* The part of a replaced line that really changed, in whole words, unless little of the line is left. */
  function markWords(was, is) {
    var a = was.text;
    var b = is.text;
    var most = Math.min(a.length, b.length);
    var head = 0;
    var tail = 0;
    while (head < most && a[head] === b[head]) head += 1;
    while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    var same = (a.slice(0, head) + a.slice(a.length - tail)).replace(/\s/g, "").length;
    if (same < a.trim().length * 0.35 || same < b.trim().length * 0.35) return;
    function word(text, at) { return /\w/.test(text[at] || ""); }
    while (head > 0 && word(a, head - 1) && (word(a, head) || word(b, head))) head -= 1;
    while (tail > 0 && word(a, a.length - tail) && (word(a, a.length - tail - 1) || word(b, b.length - tail - 1))) tail -= 1;
    was.hot = was.hot || [head, a.length - tail];
    is.hot = [head, b.length - tail];
  }

  /* ---- Drawing ---- */

  function tally(sums, who, label) {
    return h("span", { class: "tally by-" + who }, label ? h("span", null, label) : null, sums.added ? h("span", { class: "sum" }, "+" + sums.added) : null, sums.removed ? h("span", { class: "sum" }, "-" + sums.removed) : null);
  }

  function look(row) { return row.sign === "+" ? " put" : row.sign === "-" ? " cut" : ""; }

  /* A line that wraps goes on a little further in than it starts, so its depth stays readable. */
  function code(row, extra) {
    var hot = row.hot && row.hot[1] > row.hot[0];
    var depth = /^[ \t]*/.exec(row.text)[0].replace(/\t/g, "  ").length;
    return h("td", { class: "code" + look(row) + (extra || ""), vars: { "--depth": String(Math.min(depth, 24)) } },
      hot ? [row.text.slice(0, row.hot[0]), h("mark", null, row.text.slice(row.hot[0], row.hot[1])), row.text.slice(row.hot[1])] : row.text || "\xa0");
  }

  function gap(n, wide) { return h("tr", { class: "gap", key: "gap-" + n }, h("td", { colspan: String(wide) })); }

  function togetherTable(rows, title, sums, caption) {
    /* How many rows from here on are one side's, so that its name can stay in sight along all of them. */
    function run(n) {
      var end = n;
      while (end < rows.length && !rows[end].gap && rows[end].who === rows[n].who) end += 1;
      return end - n;
    }
    return h("table", { class: "diff" }, h("caption", { class: "sr" }, caption),
      h("thead", null, h("tr", null, h("th", { class: "who" }, h("span", { class: "sr" }, "Whose change")), h("th", { class: "n" }, "Yours"), h("th", { class: "n" }, "Velta"),
        h("th", { class: "code" }, h("span", { class: "head" }, h("span", null, title), sums)))),
      h("tbody", null, rows.map(function (row, n) {
        if (row.gap) return gap(n, 4);
        var first = !n || rows[n - 1].gap || rows[n - 1].who !== row.who;
        return h("tr", { key: n, class: (row.who ? "by-" + row.who : "same") + look(row) },
          first ? h("td", { class: "who", rowspan: String(run(n)) }, row.who ? h("span", null, WHO[row.who]) : null) : null,
          h("td", { class: "n" }, row.yours), h("td", { class: "n" }, row.velta), code(row));
      })));
  }

  /* Pairs the rows for two columns: what only one side added faces an empty place on the other. */
  function facing(rows) {
    var out = [];
    var held = { you: [], velta: [] };
    function flush() {
      for (var n = 0; n < Math.max(held.you.length, held.velta.length); n += 1) out.push([held.you[n] || null, held.velta[n] || null]);
      held = { you: [], velta: [] };
    }
    rows.forEach(function (row) {
      if (row.sign === "+") {
        held[row.who].push(row);
        return;
      }
      flush();
      var plain = { sign: " ", text: row.text, yours: row.yours, velta: row.velta };
      if (row.gap) out.push(row);
      else out.push([row.who === "you" || row.who === "both" ? row : plain, row.who === "velta" || row.who === "both" ? row : plain]);
    });
    flush();
    return out;
  }

  function besideTable(rows, sums, caption) {
    function half(row, side, by) {
      if (!row) return [h("td", { class: "n void" }), h("td", { class: "code void" })];
      return [h("td", { class: "n" + look(row) + by }, row[side]), code(row, by)];
    }
    return h("table", { class: "diff beside" }, h("caption", { class: "sr" }, caption),
      h("colgroup", null, h("col", { class: "col-n" }), h("col"), h("col", { class: "col-n" }), h("col")),
      h("thead", null, h("tr", null, h("th", { colspan: "2" }, h("span", { class: "head" }, h("span", null, "Your change"), sums[0])),
        h("th", { colspan: "2" }, h("span", { class: "head" }, h("span", null, "Velta's change"), sums[1])))),
      h("tbody", null, facing(rows).map(function (pair, n) {
        return pair.gap ? gap(n, 4) : h("tr", { key: n }, half(pair[0], "yours", " by-you"), half(pair[1], "velta", " by-velta"));
      })));
  }

  function aloneTable(rows, title, sum, caption) {
    return h("table", { class: "diff alone", key: title }, h("caption", { class: "sr" }, caption),
      h("colgroup", null, h("col", { class: "col-n" }), h("col")),
      h("thead", null, h("tr", null, h("th", { colspan: "2" }, h("span", { class: "head" }, h("span", null, title), sum)))),
      h("tbody", null, rows.map(function (row, n) {
        return row.gap ? gap(n, 2) : h("tr", { key: n, class: (row.who ? "by-" + row.who : "same") + look(row) }, h("td", { class: "n" }, row.sign === "-" ? row.old : row.now), code(row));
      })));
  }

  /* Opens with the first rows and keeps the rest one press away. */
  function shortened(rows, id, options, draw) {
    var lines = rows.filter(function (row) { return row.sign; }).length;
    var long = rows.length > SHOWN + SPARE;
    var whole = !long || options.opened[id];
    return [draw(whole ? rows : rows.slice(0, SHOWN)), long ? h("button", {
      type: "button", class: "unfold", key: "unfold-" + id, "aria-expanded": whole ? "true" : "false", onclick: function () { options.show(id, !whole); }
    }, icon("down"), whole ? "Show less" : "Show all " + lines + " lines") : null];
  }

  /* Each change on its own is certain where laying them over each other is not. */
  function oneAfterTheOther(diff, options) {
    return [["yours", "Your change", "you"], ["velta", "Velta's change", "velta"]].map(function (side) {
      var rows = diff.hunks.reduce(function (all, hunk) { return joined(all, pairInOrder(pieces(hunk[side[0]], side[2]))); }, []);
      var sum = tally(diff.tally[side[0]], side[2]);
      if (!rows.length) return h("p", { class: "side-missing", key: side[1] }, h("b", null, side[1]), " It is too long to show here. ", sum);
      return shortened(rows, options.id + side[0], options, function (shown) { return aloneTable(shown, side[1], sum, side[1] + " in " + options.name); });
    });
  }

  function together(diff, options) {
    var own = !diff.base;
    var rows = [];
    diff.hunks.forEach(function (hunk) {
      var laid = rows && (own ? replaced(hunk.velta) : overlay(hunk));
      rows = laid ? joined(rows, laid) : null;
    });
    if (!rows || !rows.length) return null;
    return shortened(rows, options.id, options, function (shown) {
      if (own) {
        var lost = diff.tally.velta;
        var sums = [tally({ removed: lost.removed }, "you", "Yours"), tally({ added: lost.added }, "velta", "Velta")];
        return togetherTable(shown, "What taking it would replace", h("span", { class: "tallies" }, sums), "What taking it would replace in " + options.name);
      }
      var caption = "Your change and Velta's change in " + options.name;
      if (options.beside) return besideTable(shown, [tally(diff.tally.yours, "you"), tally(diff.tally.velta, "velta")], caption);
      return togetherTable(shown, "Both changes", h("span", { class: "tallies" }, tally(diff.tally.yours, "you", "You"), tally(diff.tally.velta, "velta", "Velta")), caption);
    });
  }

  function hides(diff) {
    return diff.hunks.some(function (hunk) {
      return hunk.yours.concat(hunk.velta).some(function (side) { return side.rows.some(function (row) { return row[1].indexOf(HIDDEN) >= 0; }); });
    });
  }

  /* options: id, name, beside, opened (what the developer unfolded) and show(id, on), which changes that.
     A change with rows left out never lies over the other one, since a line that is missing would read as unchanged. */
  function view(diff, options) {
    return [
      (diff.cut && diff.base ? null : together(diff, options)) || (diff.base ? oneAfterTheOther(diff, options) : h("p", { class: "side-missing", key: "none" }, "It is too long to show here.")),
      diff.cut ? h("p", { class: "diff-note", key: "cut" }, count(diff.cut, "more row") + (diff.cut === 1 ? " is" : " are") + " left out here. Your own copy and the pull request show the whole file.") : null,
      hides(diff) ? h("p", { class: "diff-note", key: "hidden" }, "A value that looks like a secret reads as dots, so two lines can look the same.") : null
    ];
  }

  Board.diff = { view: view };
}(window.Board));
