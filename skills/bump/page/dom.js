/* What every part of the page draws with: a small keyed renderer, the icons and the words. */
window.Board = {};

(function (Board) {
  "use strict";

  var SVG = "http://www.w3.org/2000/svg";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* ---- Rendering ----
     Text from the state only ever becomes a text node or an attribute, never markup. Nodes are
     reused between renders, so a refresh keeps focus, the caret and every scroll position. */

  function h(tag, props) {
    var kids = [];
    for (var i = 2; i < arguments.length; i += 1) gather(kids, arguments[i]);
    return { tag: tag, props: props || {}, kids: kids };
  }

  function gather(into, value) {
    if (value === null || value === undefined || value === false || value === "") return;
    if (Array.isArray(value)) value.forEach(function (one) { gather(into, one); });
    else if (typeof value === "object") into.push(value);
    else if (into.length && into[into.length - 1].text !== undefined) into[into.length - 1] = { text: into[into.length - 1].text + value };
    else into.push({ text: String(value) });
  }

  function setProp(el, name, next, last) {
    if (name === "key") return;
    if (name === "value") {
      if (el.value !== next) el.value = next;
    } else if (name === "checked") {
      if (el.checked !== next) el.checked = next;
    } else if (name === "vars") {
      for (var one in next || {}) el.style.setProperty(one, next[one]);
    } else if (name.slice(0, 2) === "on") {
      listen(el, name.slice(2), next || null);
    } else if (next !== last) {
      if (name === "data-roll" && last !== undefined) rolled.push({ el: el, up: Number(next) > Number(last) });
      if (next === null || next === undefined || next === false) el.removeAttribute(name);
      else el.setAttribute(name, next === true ? "" : String(next));
    }
  }

  function listen(el, type, hear) {
    if (!el.forgeOn) el.forgeOn = {};
    if (!(type in el.forgeOn)) el.addEventListener(type, function (event) { if (el.forgeOn[type]) el.forgeOn[type](event); });
    el.forgeOn[type] = hear;
  }

  function make(node, svg) {
    if (node.text !== undefined) return document.createTextNode(node.text);
    var inSvg = svg || node.tag === "svg";
    var el = inSvg ? document.createElementNS(SVG, node.tag) : document.createElement(node.tag);
    update(el, node, inSvg);
    return el;
  }

  function update(el, node, svg) {
    var last = el.forgeProps || {};
    var name;
    for (name in last) if (!(name in node.props)) setProp(el, name, name === "value" ? "" : name === "checked" ? false : null, last[name]);
    patch(el, node.kids, svg);
    for (name in node.props) setProp(el, name, node.props[name], last[name]);
    el.forgeProps = node.props;
  }

  function patch(parent, kids, svg) {
    var old = parent.forgeKids || new Map();
    var now = new Map();
    var counts = {};
    var order = kids.map(function (node) {
      var base = node.text !== undefined ? "#" : node.tag + ":" + (node.props.key === undefined ? "" : node.props.key);
      counts[base] = (counts[base] || 0) + 1;
      var id = base + ":" + counts[base];
      var el = old.get(id);
      if (!el) el = make(node, svg);
      else if (node.text === undefined) update(el, node, svg || node.tag === "svg");
      else if (el.data !== node.text) el.data = node.text;
      now.set(id, el);
      return el;
    });
    old.forEach(function (el, id) { if (!now.has(id)) el.remove(); });
    var at = parent.firstChild;
    order.forEach(function (el) {
      if (el === at) at = at.nextSibling;
      else parent.insertBefore(el, at);
    });
    parent.forgeKids = now;
  }

  /* The numbers that changed since the last call, for the page to roll. */
  var rolled = [];
  function takeRolled() {
    var found = rolled;
    rolled = [];
    return found;
  }

  /* ---- Icons: one set, drawn on a grid of 20 ---- */

  var ICONS = {
    check: ["M4.5 10.5l3.6 3.6 7.4-8.2"],
    cross: ["M5.5 5.5l9 9M14.5 5.5l-9 9"],
    right: ["M4 10h12M11 5l5 5-5 5"],
    left: ["M16 10H4M9 5l-5 5 5 5"],
    down: ["M5.5 8l4.5 4.5L14.5 8"],
    next: ["M8 5.5l4.5 4.5L8 14.5"],
    pencil: ["M4 16l.8-3.4L13.4 4a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2L7.4 15.2 4 16z", "M12 5.5l2.5 2.5"],
    trash: ["M3.8 5.5h12.4M8 5.3V3.6h4v1.7M5.3 5.5l.7 10.9h8l.7-10.9M8.4 8.7v4.6M11.6 8.7v4.6"],
    note: ["M3.5 4.5h13v9H9.8l-3.6 3v-3H3.5z"],
    spark: ["M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.3-1.7z"],
    help: ["M7.7 7.8a2.4 2.4 0 1 1 3.4 2.1c-.7.4-1.1.9-1.1 1.7M10 14v.1", "M10 17.2a7.2 7.2 0 1 0 0-14.4 7.2 7.2 0 0 0 0 14.4z"],
    lock: ["M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9"],
    alert: ["M10 3.5l7 12.5H3z", "M10 8.3v3.5M10 13.8v.1"],
    past: ["M3.8 7.2A7 7 0 1 1 3 10.5", "M3.5 3.7v3.7h3.7", "M10 6.5V10l2.5 1.7"],
    blind: ["M3 10s2.5-4.5 7-4.5S17 10 17 10s-2.5 4.5-7 4.5S3 10 3 10z", "M4 16L16 4"],
    branch: ["M6 7v6M14 9c0 3.5-4.5 2.5-7.2 4.4", "M6 7a1.7 1.7 0 1 0 0-3.4A1.7 1.7 0 0 0 6 7zM6 16.4A1.7 1.7 0 1 0 6 13a1.7 1.7 0 0 0 0 3.4zM14 9a1.7 1.7 0 1 0 0-3.4A1.7 1.7 0 0 0 14 9z"],
    out: ["M8 5H5v10h10v-3M11 4.5h4.5V9M15 5l-6 6"],
    copy: ["M7.5 7.5h8.5V16H7.5z", "M12.5 7.5V4H4v8.5h3.5"],
    terminal: ["M3 4.5h14v11H3z", "M6 8l2.2 2L6 12M10.5 12.5H14"],
    play: ["M6.5 4.5l9 5.5-9 5.5z"],
    clock: ["M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M10 6.3V10l2.5 1.6"],
    shield: ["M10 3l6 2.2v4.3c0 3.7-2.5 6.3-6 7.5-3.5-1.2-6-3.8-6-7.5V5.2z", "M7.3 10l2 2 3.5-3.8"],
    link: ["M8.5 11.5l3-3M9.3 6.3l1.5-1.5a3.1 3.1 0 0 1 4.4 4.4l-1.5 1.5M10.7 13.7l-1.5 1.5a3.1 3.1 0 0 1-4.4-4.4l1.5-1.5"],
    undo: ["M7 4.5L3.5 8 7 11.5", "M3.5 8H12a4 4 0 0 1 0 8H8"],
    fresh: ["M10 4v12M4 10h12"],
    version: ["M10 16V4.5M5 9.5l5-5 5 5"],
    patch: ["M10 12.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z"],
    structural: ["M10 3.5l6.5 3.3L10 10 3.5 6.8zM3.5 10.2L10 13.5l6.5-3.3M3.5 13.5L10 16.7l6.5-3.2"],
    person: ["M10 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 16.5c.6-3 3-4.5 6-4.5s5.4 1.5 6 4.5"],
    behaviour: ["M11 3L4.5 11.5H10L9 17l6.5-8.5H10z"],
    docs: ["M4 5h12M4 8.3h12M4 11.7h8M4 15h5"],
    settings: ["M3 6.5h7M14 6.5h3M3 13.5h3M10 13.5h7", "M12 8.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 15.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
    formatting: ["M4 5h12M8 8.3h8M8 11.7h8M4 15h12M4 8.5l1.8 1.5L4 11.5"],
    "own-file": ["M5 3h6.5L15 6.5V17H5zM11.3 3v3.7H15", "M10 9.5v4M8 11.5h4"],
    unplugged: ["M7 3.5V7M13 3.5V7M5 7h10v2.5a5 5 0 0 1-10 0zM10 14.5V17M3.5 16.5l13-13"]
  };

  var ARCH = "M453.63 262.99C454.72 266.26 455.27 269.68 455.24 273.13C455.24 278.87 453.3 283.24 449.35 286.17"
    + "C445.22 289.32 438.9 290.92 430.34 290.92H430.08L317.88 290.85L290.38 291C286.95 291 283.54 290.44 280.29 289.35"
    + "C270.38 286.1 266.86 278.13 269.72 265.42L286.62 210.9H321.72Q325.08 210.9 328.59 209.61Q332.09 208.33 335.21 205.95"
    + "Q338.32 203.57 340.57 200.47Q342.82 197.36 343.86 194Q344.9 190.64 344.58 187.53Q344.25 184.43 342.61 182.05"
    + "Q340.97 179.67 338.27 178.39Q335.56 177.1 332.2 177.1H297.1L304.26 154Q305.94 148.57 310.97 144.74"
    + "Q315.99 140.9 321.42 140.9H351.42Q354.78 140.9 358.29 139.61Q361.79 138.33 364.91 135.95Q368.02 133.57 370.27 130.47"
    + "Q372.52 127.36 373.56 124Q374.6 120.64 374.28 117.53Q373.95 114.43 372.31 112.05Q370.67 109.67 367.97 108.39"
    + "Q365.26 107.1 361.9 107.1H331.9Q312.47 107.1 294.48 120.84Q276.48 134.57 270.46 154L258.06 194.01L232.84 275.36"
    + "C230.78 280.05 228.09 283.6 224.77 286.03C220.33 289.27 213.94 290.89 205.6 290.89Q188.97 290.9 183.38 283.05"
    + "Q180.55 279.08 180.55 273.09C180.54 269.66 181.09 266.25 182.16 262.99L238.32 84.43Q252.44 39.2 271.04 19.6"
    + "C283.44 6.53 299.07 0 317.92 0C336.7 0.04 352.3 6.59 364.7 19.65C377.11 32.7 388.02 54.31 397.43 84.48L446.23 239.6Z";
  var SPEED = "M26 146L156 137M70 192L148 186M120 90L184 85";

  function icon(name, className) {
    return h("svg", { class: "icon" + (className ? " " + className : ""), viewBox: "0 0 20 20", "aria-hidden": "true" },
      ICONS[name].map(function (d) { return h("path", { d: d }); }));
  }

  function lockup() {
    return h("svg", { class: "lockup", viewBox: "8 -4 452 300", "aria-hidden": "true" },
      h("path", { class: "speed", d: SPEED }), h("path", { class: "arch", d: ARCH }));
  }

  /* ---- Words and numbers ---- */

  function number(n) { return Number(n).toLocaleString("en-US"); }
  function count(n, one, many) { return number(n) + " " + (n === 1 ? one : many || one + "s"); }
  function list(names) {
    if (names.length < 2) return names.join("");
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }
  function sentence(text) {
    text = String(text || "").trim();
    return !text || /[.!?]$/.test(text) ? text : text + ".";
  }
  function day(value) {
    var plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
    if (plain) return Number(plain[3]) + " " + MONTHS[plain[2] - 1] + " " + plain[1];
    var date = new Date(value);
    return isNaN(date) ? "" : date.getDate() + " " + MONTHS[date.getMonth()] + " " + date.getFullYear();
  }
  function clock(value) {
    var date = new Date(value);
    return isNaN(date) ? "" : ("0" + date.getHours()).slice(-2) + ":" + ("0" + date.getMinutes()).slice(-2);
  }
  function sizeText(size) {
    return [["files", "file"], ["lines", "line"]].filter(function (one) { return size && typeof size[one[0]] === "number"; })
      .map(function (one) { return count(size[one[0]], one[1]); }).join(", ");
  }
  function roll(n, className) { return h("span", { class: "roll" + (className ? " " + className : ""), "data-roll": String(n) }, number(n)); }
  function kbd(text) { return h("kbd", { "aria-hidden": "true" }, text); }

  function draw(parent, kids) { patch(parent, h("", null, kids).kids); }

  Board.dom = { h: h, draw: draw, takeRolled: takeRolled, icon: icon, lockup: lockup, roll: roll, kbd: kbd };
  Board.words = { number: number, count: count, list: list, sentence: sentence, day: day, clock: clock, sizeText: sizeText };
}(window.Board));
