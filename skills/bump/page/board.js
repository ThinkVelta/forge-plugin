(function () {
  "use strict";

  var SVG = "http://www.w3.org/2000/svg";
  var KEY = "forge-board-key";
  var POLL_MS = 1500;
  var HEADER = "X-Forge-Board";

  /* ---- Rendering: a small keyed patcher ----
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
    } else if (name.slice(0, 2) === "on") {
      if (!el.forgeOn) el.forgeOn = {};
      var type = name.slice(2);
      if (!(type in el.forgeOn)) el.addEventListener(type, function (event) { if (el.forgeOn[type]) el.forgeOn[type](event); });
      el.forgeOn[type] = next || null;
    } else if (next !== last) {
      if (next === null || next === undefined || next === false) el.removeAttribute(name);
      else el.setAttribute(name, next === true ? "" : String(next));
    }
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

  /* ---- Icons ---- */

  var ICONS = {
    check: ["M5 12.5l4.5 4.5L19 7.5"],
    cross: ["M6.5 6.5l11 11", "M17.5 6.5l-11 11"],
    right: ["M4.5 12h15", "M13.5 6l6 6-6 6"],
    left: ["M19.5 12h-15", "M10.5 6l-6 6 6 6"],
    down: ["M6 9.5l6 6 6-6"],
    info: ["M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z", "M12 11.2v5", "M12 7.8v.1"],
    notice: ["M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z", "M12 7.8v5", "M12 16.1v.1"],
    alert: ["M12 4L2.8 19.8h18.4z", "M12 10v4.4", "M12 17v.1"],
    past: ["M4 5v4.5h4.5", "M4.6 9.3a8.4 8.4 0 1 1-.9 4.7", "M12 8v4.5l3 1.8"],
    lock: ["M5.5 11h13v9h-13z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
    note: ["M4 5h16v11.5H11L6.5 20.5v-4H4z"],
    spark: ["M11 4l1.9 5.1L18 11l-5.1 1.9L11 18l-1.9-5.1L4 11l5.1-1.9z", "M18.5 15.5v5", "M16 18h5"],
    branch: ["M6.5 4v11", "M6.5 15a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z", "M17.5 4a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z", "M17.5 9a8 8 0 0 1-8.4 8"],
    pull: ["M6 9v11", "M6 4a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z", "M18 15a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z", "M18 15V9a3 3 0 0 0-3-3h-3", "M14.5 3L11.5 6l3 3"],
    out: ["M14 4.5h5.5V10", "M19.5 4.5L11 13", "M17.5 14v5.5h-13v-13H10"],
    tag: ["M4 4h8l8.5 8.5-8 8L4 12z", "M8 8v.1"],
    file: ["M6 3.5h8l4 4v13H6z", "M14 3.5v4h4"],
    link: ["M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2", "M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"],
    layers: ["M12 3.5l9 5-9 5-9-5z", "M3.5 13l8.5 4.7 8.5-4.7"],
    copy: ["M9 9h11v11H9z", "M5.5 15H4V4h11v1.5"],
    play: ["M7 4.5l12 7.5-12 7.5z"],
    shield: ["M12 3l7.5 3v5.5c0 4.6-3 7.9-7.5 9.5c-4.5-1.6-7.5-4.9-7.5-9.5V6z", "M8.8 12l2.3 2.3 4.2-4.4"],
    clock: ["M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17z", "M12 8v4.3l2.8 1.7"],
    terminal: ["M3.5 4.5h17v15h-17z", "M7.5 9.5l2.8 2.5-2.8 2.5", "M12.5 15h4"],
    person: ["M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8z", "M4.5 20.5c.6-3.9 3.6-6 7.5-6s6.9 2.1 7.5 6"],
    done: ["M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z", "M8 12.3l2.8 2.8L16 9.6"]
  };

  function icon(name, className) {
    return h("svg", { class: "icon" + (className ? " " + className : ""), viewBox: "0 0 24 24", "aria-hidden": "true" },
      ICONS[name].map(function (d) { return h("path", { d: d }); }));
  }

  /* ---- Words ---- */

  var KINDS = { structural: "Structural change", "new": "New item", version: "New version", patch: "Patch only" };
  var KIND_WORDS = { structural: "structural change", "new": "new item", version: "new version", patch: "patch" };
  var MERGE = [
    ["always", "Merge and resolve everything yourself", "Every bundle merges itself once its checks pass, without waiting for the review. A bundle that touches your code merges too. The session works out by itself how to migrate it."],
    ["open", "Merge when nothing is open", "A bundle merges itself once its checks pass and no review finding is open. A bundle that touches your code waits for you to confirm it."],
    ["unchanged", "Merge only when unchanged", "Only a bundle whose items landed exactly as Velta shipped them merges itself. The others wait for you to confirm them."],
    ["person", "A person always merges", "Every bundle waits for you to merge it."]
  ];
  var WAITS = {
    always: "Nothing waits here now unless something went wrong. The session merges every pull request, the ones that touch your code included.",
    open: "A pull request waits here when it touches code you changed. A person confirms it before it merges.",
    unchanged: "A pull request waits here when it did not land exactly as Velta shipped it, such as one that touches code you changed.",
    person: "A pull request waits here when the copy leaves its merge to a person."
  };
  var LANES = [
    ["queued", "Queued", "Nothing waits to start."],
    ["running", "Running", "Nothing runs right now."],
    ["review", "In review", "No pull request in review."],
    ["you", "Needs you", "Nothing waits for you."],
    ["merged", "Merged", "Nothing merged yet."]
  ];
  var STAGES = { queued: "Queued", building: "Building", "pr-open": "Pull request open", checks: "Checks running", review: "In review", waiting: "Waits for you", failed: "Failed", merged: "Merged" };
  var TRACK = ["Queued", "Building", "Pull request", "Checks", "Review", "Merged"];
  var TRACK_AT = { queued: 0, building: 1, "pr-open": 2, checks: 3, review: 4, waiting: 5, merged: 6 };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var NOT_SAVED = "That did not save. Try again.";
  var NO_CLIPBOARD = "The clipboard is not available here.";

  function count(n, one, many) { return number(n) + " " + (n === 1 ? one : many || one + "s"); }
  function number(n) { return Number(n).toLocaleString("en-US"); }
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
  function nameOf(one) { return one.name || one.id; }
  function webAddress(url) { return /^https?:\/\//i.test(url || "") ? url : null; }

  /* ---- What this page holds itself ---- */

  var state = null;
  var key = null;
  var gate = null;            // "no-key" or "bad-key": the address holds no key, or one the server refuses
  var offline = false;
  var trouble = null;         // what a server that does answer says is wrong with the board's files
  var missed = false;         // the server was away since the last good poll, so saves may have failed
  var unsaved = false;        // a save of typed text failed, so that text is on this page alone
  var ui = {
    step: "coming", item: null, pane: false, lane: null, drawer: null, pop: null,
    clean: false, bundles: false, details: {}, allFiles: {}, fresh: {}, flash: {},
    notes: {}, edits: {}, reasons: {}, picked: {}
  };
  var toasts = [];
  var toastSeq = 0;
  var opener = null;
  var phoneQuery = window.matchMedia("(max-width: 779px)");
  var PATHS = { coming: "/", decide: "/decide", start: "/start", run: "/run", done: "/done" };

  function phone() { return phoneQuery.matches; }
  function byId(id) { return document.getElementById(id); }
  function item(id) { return state.items.find(function (one) { return one.id === id; }) || null; }
  function open() { return state.phase === "deciding"; }
  function deciding() { return state.items.filter(function (one) { return one.group === "decide"; }); }
  function undecided() { return deciding().filter(function (one) { return !one.choice; }); }
  function unseen(one) { return one.notes.filter(function (note) { return note.who === "claude" && !note.seen; }); }
  function waiting(one) { return one.notes.filter(function (note) { return note.who === "you" && note.status === "waiting"; }); }

  /* ---- Talking to the server ---- */

  var chain = Promise.resolve();
  var pending = 0;

  function call(method, path, body) {
    pending += 1;
    var result = chain.then(function () { return send(method, path, body); });
    chain = result.then(settle, settle);
    return result;
  }

  function settle() { pending -= 1; }

  function send(method, path, body) {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, 10000);
    var headers = {};
    headers[HEADER] = key;
    if (body) headers["Content-Type"] = "application/json";
    return fetch(path, {
      method: method, headers: headers, body: body ? JSON.stringify(body) : undefined,
      cache: "no-store", credentials: "omit", signal: stop.signal
    }).then(function (response) {
      if (response.status === 204) return { status: 204, data: null };
      return response.json().then(
        function (data) { return { status: response.status, data: data }; },
        function () { return { status: response.status, data: null }; }
      );
    }).finally(function () { clearTimeout(timer); });
  }

  function refused(status) { return status === 401 || status === 403; }

  function poll() {
    if (!key || document.hidden || pending) return Promise.resolve();
    return call("GET", "/api/state" + (state ? "?rev=" + encodeURIComponent(state.rev) : "")).then(function (answer) {
      if (refused(answer.status)) {
        gate = "bad-key";
        render();
      } else if (answer.status === 204 || (answer.status === 200 && answer.data)) {
        var back = offline || gate;
        offline = false;
        trouble = null;
        gate = null;
        if (answer.data) take(answer.data);
        else if (back) render();
        if (missed) {
          missed = false;
          flush(false);
        }
      } else {
        lost(answer.data && answer.data.error);
      }
    }, function () { lost(); });
  }

  function lost(words) {
    if (offline && trouble === (words || null)) return;
    offline = missed = true;
    trouble = words || null;
    render();
  }

  function loop() {
    poll().then(function () { setTimeout(loop, POLL_MS); }, function () { setTimeout(loop, POLL_MS); });
  }

  /* A write answers with the new state; a refusal says why in words. */
  function write(path, body) {
    var typed = Boolean(body && "text" in body);
    return call("POST", path, body || {}).then(function (answer) {
      if (answer.status === 200 && answer.data) {
        offline = false;
        trouble = null;
        take(answer.data);
        return true;
      }
      if (refused(answer.status)) gate = "bad-key";
      unsaved = unsaved || typed;
      toast(answer.data && answer.data.error ? answer.data.error : NOT_SAVED, "alert");
      render();
      return false;
    }, function () {
      unsaved = unsaved || typed;
      lost();
      toast(NOT_SAVED, "alert");
      render();
      return false;
    });
  }

  function take(next) {
    var last = state;
    state = next;
    follow(last);
    if (last && last.run && next.run) announceMoves(last.run, next.run);
    render();
    markSeen();
    keepEdits();
  }

  /* Keeps the open step in line with the phase: a run has no way back to Decide. */
  function follow(last) {
    var step = ui.step;
    if (state.phase === "running") step = "run";
    else if (state.phase === "done") step = "done";
    else if (state.phase === "closed") step = "start";
    else if (step === "run" || step === "done") step = "start";
    if (step !== ui.step) {
      ui.step = step;
      ui.drawer = null;
      history.replaceState({ step: step }, "", PATHS[step]);
    }
    if (ui.item && !item(ui.item)) ui.item = null;
    if (step === "decide" && !ui.item && !phone()) ui.item = firstItem();
    if (last && last.phase !== state.phase) {
      ui.pop = null;
      announce({
        handed: "Handed to your Claude session.", deciding: "The session handed the board back.",
        running: "The migration is running.", done: "The migration is done.", closed: "The board is closed."
      }[state.phase] || "");
    }
  }

  function firstItem() {
    var first = undecided()[0] || deciding()[0] || state.items.find(function (one) { return one.group === "required"; });
    return first ? first.id : null;
  }

  function announceMoves(last, next) {
    var before = {};
    last.bundles.forEach(function (one) { before[one.id] = one.column; });
    var said = [];
    next.bundles.forEach(function (one) {
      if (before[one.id] && before[one.id] !== one.column) {
        flash(one.id);
        said.push(one.title + ", " + laneName(one.column));
      }
    });
    if (said.length) announce(said.join(". "));
  }

  function laneName(column) {
    var lane = LANES.find(function (one) { return one[0] === column; });
    return lane ? lane[1] : column;
  }

  function announce(text) {
    if (!text) return;
    byId("announce").textContent = "";
    setTimeout(function () { byId("announce").textContent = text; }, 60);
  }

  function flash(id) {
    ui.flash[id] = true;
    setTimeout(function () { delete ui.flash[id]; render(); }, 1150);
  }

  /* ---- Toasts ---- */

  function toast(text, kind) {
    toastSeq += 1;
    var id = toastSeq;
    toasts = toasts.concat({ id: id, text: text, kind: kind || "info" }).slice(-4);
    renderToasts();
    setTimeout(function () { dismiss(id); }, 4800);
  }

  function dismiss(id) {
    toasts = toasts.filter(function (one) { return one.id !== id; });
    renderToasts();
  }

  function renderToasts() {
    patch(byId("toasts"), toasts.map(function (one) {
      return h("div", { key: one.id, class: "toast", role: one.kind === "alert" ? "alert" : "status" },
        icon(one.kind === "alert" ? "notice" : one.kind === "done" ? "done" : "info"),
        h("p", null, one.text),
        h("button", { type: "button", class: "close", "aria-label": "Dismiss", onclick: function () { dismiss(one.id); } }, icon("cross")));
    }));
  }

  function copyText(text, said, failed) {
    var copied = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error("none"));
    return copied.then(function () { toast(said || "Copied to the clipboard.", "done"); }, function () { toast(failed || NO_CLIPBOARD, "alert"); });
  }

  /* ---- Moving about ---- */

  function go(step, options) {
    options = options || {};
    var same = ui.step === step;
    ui.step = step;
    ui.pop = null;
    ui.drawer = null;
    ui.pane = false;
    if (step === "decide") {
      if (options.item) ui.item = options.item;
      else if (!same || !ui.item) ui.item = phone() ? null : firstItem();
      ui.pane = Boolean(options.item) && phone();
      openCleanFor(ui.item);
    }
    history.pushState({ step: step, item: ui.item, pane: ui.pane }, "", PATHS[step]);
    render();
    window.scrollTo(0, 0);
    focusHeading();
    markSeen();
  }

  function focusHeading() {
    var heading = document.querySelector(ui.pane ? "#pane h2" : "main h1");
    if (heading) heading.focus({ preventScroll: true });
  }

  function openItem(id, focusPane) {
    var inside = ui.pane;
    ui.item = id;
    ui.pop = null;
    openCleanFor(id);
    ui.pane = phone();
    /* On a phone the card covers the list. `list` says that the list is the step right before it. */
    var place = { step: "decide", item: id, pane: ui.pane, list: ui.pane && (!inside || Boolean(history.state && history.state.list)) };
    if (ui.pane && !inside) history.pushState(place, "", PATHS.decide);
    else history.replaceState(place, "", PATHS.decide);
    render();
    if (phone()) window.scrollTo(0, 0);
    if (phone() || focusPane) {
      var heading = document.querySelector("#pane h2");
      if (heading) heading.focus({ preventScroll: true });
    }
    markSeen();
  }

  function openCleanFor(id) {
    var one = id && item(id);
    if (one && one.group === "clean") ui.clean = true;
  }

  function closePane() {
    var id = ui.item;
    if (history.state && history.state.list) {
      history.back();
      return;
    }
    ui.pane = false;
    history.replaceState({ step: "decide", item: id }, "", PATHS.decide);
    render();
    window.scrollTo(0, 0);
    focusRow(id);
  }

  function focusRow(id) {
    var row = id && byId("row-" + id);
    if (row) row.focus();
  }

  window.addEventListener("popstate", function (event) {
    if (!state) return;
    var place = event.state || { step: stepFromPath() };
    var left = ui.pane ? ui.item : null;
    if (open() || state.phase === "handed") {
      ui.step = place.step in PATHS && place.step !== "run" && place.step !== "done" ? place.step : "coming";
      if (place.item && item(place.item)) ui.item = place.item;
      ui.pane = Boolean(place.pane && item(place.item)) && phone();
      if (ui.step === "decide" && !ui.item && !phone()) ui.item = firstItem();
    } else {
      history.replaceState({ step: ui.step }, "", PATHS[ui.step]);
    }
    ui.pop = null;
    render();
    if (left && !ui.pane && ui.step === "decide") focusRow(left);
  });

  function stepFromPath() {
    for (var step in PATHS) if (PATHS[step] === location.pathname) return step;
    return "coming";
  }

  /* Replies count as read once their card is open in front of someone; they keep the New mark until the card is left. */
  function markSeen() {
    if (!state || document.hidden) return;
    var shown = [];
    if (ui.step === "decide" && ui.item && (!phone() || ui.pane)) shown = [ui.item];
    else if (ui.drawer && ui.drawer.kind === "bundle") {
      var bundle = findBundle(ui.drawer.id);
      shown = bundle ? bundle.items : [];
    } else if (ui.drawer && ui.drawer.kind === "notes") {
      shown = state.items.map(function (one) { return one.id; });
    }
    var ids = [];
    shown.forEach(function (id) {
      var one = item(id);
      if (one) unseen(one).forEach(function (note) { if (!ui.fresh[note.id]) { ui.fresh[note.id] = true; ids.push(note.id); } });
    });
    if (ids.length) write("/api/seen", { ids: ids });
  }

  /* ---- Choices ---- */

  function decide(id, choice) {
    var before = state;
    var one = item(id);
    if (!one || one.choice === choice) return;
    write("/api/decide", { id: id, choice: choice }).then(function (saved) {
      if (!saved) return;
      if (ui.item === id && choice === "decline") {
        var field = byId("reason-" + id);
        var active = document.activeElement;
        if (field && (!active || active === document.body || active.closest(".choices"))) field.focus();
      }
      tellMoves(before, id, choice);
    });
  }

  function tellMoves(before, id, choice) {
    var moved = [];
    var back = { waits: [], taken: [], declined: [] };
    state.items.forEach(function (one) {
      var was = before.items.find(function (old) { return old.id === one.id; });
      if (!was || one.id === id || was.choice === one.choice) return;
      flash(one.id);
      if (one.auto && one.auto.id === id) moved.push(nameOf(one));
      else if (!one.choice) back.waits.push(nameOf(one));
      else back[one.choice === "take" ? "taken" : "declined"].push(nameOf(one));
    });
    var said = [];
    var name = nameOf(item(id));
    if (moved.length && choice === "decline") said.push("Declined " + name + ", and with it " + list(moved) + ", which " + (moved.length === 1 ? "needs" : "need") + " it.");
    else if (moved.length) said.push("Took " + name + ", and with it " + list(moved) + ", which it needs.");
    if (back.waits.length) said.push(list(back.waits) + (back.waits.length === 1 ? " waits" : " wait") + " for your decision again.");
    if (back.taken.length) said.push(list(back.taken) + (back.taken.length === 1 ? " is" : " are") + " taken again.");
    if (back.declined.length) said.push(list(back.declined) + (back.declined.length === 1 ? " is" : " are") + " declined again.");
    if (said.length) {
      render();
      toast(said.join(" "));
    }
  }

  /* ---- Notes and reasons ---- */

  function saveNote(id, asked) {
    var text = (ui.notes[id] || "").trim();
    if (!text) {
      if (asked) {
        toast("Write the note first.");
        var empty = byId("note-" + id);
        if (empty) empty.focus();
      }
      return;
    }
    if (savingNote[id] === text) return;
    savingNote[id] = text;
    write("/api/note", { item: id, text: text }).then(function (saved) {
      delete savingNote[id];
      if (saved && (ui.notes[id] || "").trim() === text) delete ui.notes[id];
      render();
    });
  }
  var savingNote = {};

  function editNote(id, note) {
    ui.edits[note.id] = { item: id, text: note.text, was: note.text };
    render();
    var field = byId("edit-" + note.id);
    field.focus();
    field.parentNode.scrollIntoView({ block: "nearest" });
    field.setSelectionRange(field.value.length, field.value.length);
  }

  function endEdit(noteId, refocus) {
    var id = ui.edits[noteId].item;
    delete ui.edits[noteId];
    render();
    var next = refocus && (byId("change-" + noteId) || byId("note-" + id));
    if (next) next.focus();
  }

  function waits(edit, noteId) {
    var one = item(edit.item);
    return Boolean(one) && waiting(one).some(function (note) { return note.id === noteId; });
  }

  /* Claude can read a note while it is being edited. The new text then goes out as a note of its own. */
  function saveEdit(noteId, asked) {
    if (!(noteId in ui.edits)) return;
    var edit = ui.edits[noteId];
    var text = edit.text.trim();
    if (!text) {
      if (asked) toast("Write the note first.");
      return;
    }
    if (text === edit.was) {
      endEdit(noteId, asked);
      return;
    }
    if (savingNote[noteId] === text) return;
    savingNote[noteId] = text;
    var read = !waits(edit, noteId);
    write(read ? "/api/note" : "/api/note/edit", read ? { item: edit.item, text: text } : { id: noteId, text: text }).then(function (saved) {
      delete savingNote[noteId];
      edit.refused = read && !saved;
      if (!saved) return;
      edit.was = text;
      if (ui.edits[noteId] === edit && edit.text.trim() === text) endEdit(noteId, asked);
    });
  }

  /* Sends an edit that was left just as Claude read its note. One that is refused then is not sent on every refresh. */
  function keepEdits() {
    Object.keys(ui.edits).forEach(function (noteId) {
      var edit = ui.edits[noteId];
      if (!edit.refused && !holdsFocus("editor-" + noteId) && !waits(edit, noteId)) saveEdit(noteId);
    });
  }

  function saveReason(id) {
    var one = item(id);
    if (!one || !(id in ui.reasons)) return;
    var text = ui.reasons[id];
    if (text.trim() === (one.reason || "").trim()) {
      delete ui.reasons[id];
      return;
    }
    write("/api/reason", { id: id, text: text.trim() }).then(function (saved) {
      if (saved && ui.reasons[id] === text) delete ui.reasons[id];
      render();
    });
  }

  /* Leaving the field saves, a moment later, so that a click on Take or Decline lands first.
     Leaving the window does not: the field still holds the focus then. */
  function onLeave(id, save) {
    return function () {
      setTimeout(function () {
        if (document.hasFocus() && !holdsFocus(id)) save();
      }, 200);
    };
  }

  function holdsFocus(id) {
    var el = byId(id);
    return Boolean(el) && el.contains(document.activeElement);
  }

  /* Saves what is typed: all of it, or only what stands in a field that was left. */
  function flush(all) {
    Object.keys(ui.edits).forEach(function (id) { if (all || !holdsFocus("editor-" + id)) saveEdit(id); });
    Object.keys(ui.notes).forEach(function (id) { if (all || !holdsFocus("note-" + id)) saveNote(id); });
    Object.keys(ui.reasons).forEach(function (id) { if (all || !holdsFocus("reason-" + id)) saveReason(id); });
  }

  /* ---- Panels, menus and hints ---- */

  function togglePop(name, event) {
    ui.pop = ui.pop && ui.pop.name === name ? null : { name: name, anchor: event.currentTarget };
    hideTip();
    render();
    if (ui.pop) {
      var pop = byId("pop");
      var first = pop.querySelector('[aria-checked="true"]') || pop.querySelector("button");
      (pop.classList.contains("menu") && first ? first : pop).focus();
    }
  }

  function closePop(refocus) {
    if (!ui.pop) return;
    var anchor = ui.pop.anchor;
    ui.pop = null;
    render();
    if (refocus && anchor.isConnected) anchor.focus();
  }

  function info(name, label, content) {
    pops[name] = { label: label, content: content };
    return h("button", {
      type: "button", class: "info", "aria-label": label, "aria-haspopup": "dialog",
      "aria-expanded": ui.pop && ui.pop.name === name ? "true" : "false",
      onclick: function (event) { togglePop(name, event); }
    }, icon("info"));
  }

  var pops = {};

  function renderPop() {
    var layer = byId("layer");
    var pop = ui.pop && pops[ui.pop.name];
    if (!pop || !ui.pop.anchor.isConnected) {
      ui.pop = null;
      patch(layer, []);
      return;
    }
    patch(layer, [h("div", {
      id: "pop", key: ui.pop.name, class: "pop" + (pop.menu ? " menu" : ""), role: pop.menu ? "menu" : "dialog",
      "aria-label": pop.label, tabindex: "-1", onkeydown: popKeys
    }, pop.content())]);
    var at = ui.pop.anchor.getBoundingClientRect();
    var box = byId("pop");
    place(box, at.right > window.innerWidth / 2 ? at.right - box.offsetWidth : at.left, at.bottom + 6, at.top - 6);
  }

  function place(box, left, below, above) {
    var top = below + box.offsetHeight > window.innerHeight - 8 && above - box.offsetHeight > 8 ? above - box.offsetHeight : below;
    left = Math.max(8, Math.min(left, window.innerWidth - box.offsetWidth - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - box.offsetHeight - 8));
    box.style.left = Math.round(left) + "px";
    box.style.top = Math.round(top) + "px";
  }

  function popKeys(event) {
    var buttons = Array.from(event.currentTarget.querySelectorAll("button, a[href]"));
    var at = buttons.indexOf(document.activeElement);
    if (event.key === "Tab") {
      var leaving = event.shiftKey ? at <= 0 : at === buttons.length - 1 || !buttons.length;
      if (leaving || event.currentTarget.classList.contains("menu")) {
        if (event.shiftKey) event.preventDefault();
        closePop(true);
      }
    } else if (event.currentTarget.classList.contains("menu") && ["ArrowDown", "ArrowUp", "Home", "End"].indexOf(event.key) >= 0) {
      event.preventDefault();
      var to = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : at + (event.key === "ArrowDown" ? 1 : -1);
      buttons[(to + buttons.length) % buttons.length].focus();
    }
  }

  document.addEventListener("pointerdown", function (event) {
    hideTip();
    if (ui.pop && !event.target.closest("#pop") && !ui.pop.anchor.contains(event.target)) closePop(false);
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || event.isComposing) return;
    if (hideTip()) return;
    if (ui.pop) closePop(true);
    else if (ui.drawer) closeDrawer();
  });

  window.addEventListener("resize", function () { if (state) render(); });
  document.addEventListener("scroll", function (event) {
    hideTip();
    if (ui.pop && !(event.target.closest && event.target.closest("#pop"))) renderPop();
    if (event.target.classList && event.target.classList.contains("scroll")) fade(event.target);
  }, true);

  var tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  tip.setAttribute("aria-hidden", "true");
  document.body.appendChild(tip);

  function showTip(el) {
    tip.textContent = el.getAttribute("aria-description");
    tip.hidden = false;
    var at = el.getBoundingClientRect();
    place(tip, at.left + at.width / 2 - tip.offsetWidth / 2, at.bottom + 7, at.top - 7);
  }

  function hideTip() {
    if (tip.hidden) return false;
    tip.hidden = true;
    return true;
  }

  document.addEventListener("pointerover", function (event) {
    var el = event.target.closest && event.target.closest("[aria-description]");
    if (event.pointerType === "touch") return;
    if (el) showTip(el);
    else hideTip();
  });
  document.addEventListener("focusin", function (event) {
    if (event.target.matches("[aria-description]:focus-visible")) showTip(event.target);
    else hideTip();
  });

  /* ---- Pieces ---- */

  function button(label, look, props) {
    var all = { type: "button", class: "button " + look };
    for (var name in props) all[name] = props[name];
    return h("button", all, label);
  }

  function stepLink(step, className, content) {
    return h("a", {
      href: PATHS[step], class: className,
      onclick: function (event) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
        event.preventDefault();
        go(step);
      }
    }, content);
  }

  function command(text, wide, said) {
    return h("button", {
      type: "button", class: "command" + (wide ? " wide" : ""), "aria-label": "Copy " + text,
      onclick: function () { copyText(text, said); }
    }, text, icon("copy"));
  }

  function toggle(label, expanded, onclick, controls) {
    return h("button", { type: "button", class: "toggle", "aria-expanded": expanded ? "true" : "false", "aria-controls": expanded ? controls : null, onclick: onclick }, icon("down"), label);
  }

  function pullLink(pr) {
    if (!pr || !pr.number) return null;
    var url = webAddress(pr.url);
    if (!url) return h("span", { class: "pr" }, icon("pull"), "#" + pr.number);
    return h("a", { class: "pr", href: url, target: "_blank", rel: "noopener noreferrer", "aria-label": "Pull request #" + pr.number + ", opens in a new tab" },
      icon("pull"), "#" + pr.number, icon("out"));
  }

  function brand() {
    return h("div", { class: "brand" },
      h("svg", { class: "mark", viewBox: "0 0 28 22", "aria-hidden": "true" },
        h("path", { d: "M5.5 7h6.5M1.5 11.5h8.5M4.5 16h4" }), h("path", { d: "M12 19L18 3h3.2L26 19h-8.5l3-8" })),
      h("span", { class: "brand-name" }, "Velta Forge"),
      h("span", { class: "brand-sub" }, "Migration board"));
  }

  /* ---- Top bar and steps ---- */

  function copyNotes() {
    closePop(false);
    copyText(state.notes.text, "Copied " + count(state.notes.waiting, "note") + ". Paste " + (state.notes.waiting === 1 ? "it" : "them") + " into the Claude session in this copy.",
      "The clipboard is not available here. Run /forge:board in the Claude session instead.");
  }

  var BOARD_COPIED = "Copied /forge:board. Run it in the Claude session in this copy, and Claude answers on each card.";

  function notesCluster() {
    var waits = state.notes.waiting;
    if (waits) {
      var words = count(waits, "note") + " for Claude";
      if (phone()) {
        pops.notes = {
          label: "Bring your notes to Claude", menu: true,
          content: function () {
            return [
              h("button", { type: "button", class: "menu-item", role: "menuitem", onclick: copyNotes }, icon("copy"), h("b", null, "Copy for Claude"), h("small", null, "Paste it into the Claude session in this copy.")),
              h("button", { type: "button", class: "menu-item", role: "menuitem", onclick: function () { closePop(true); copyText("/forge:board", BOARD_COPIED); } }, icon("terminal"), h("b", { class: "mono" }, "/forge:board"), h("small", null, "Run it there, and Claude answers on each card."))
            ];
          }
        };
        return h("div", { class: "notes-cluster", key: "notes" },
          h("button", { type: "button", class: "button outline small", "aria-haspopup": "menu", "aria-expanded": ui.pop && ui.pop.name === "notes" ? "true" : "false", "aria-label": words, onclick: function (event) { togglePop("notes", event); } },
            icon("note"), count(waits, "note"), icon("down")));
      }
      return h("div", { class: "notes-cluster", key: "notes" },
        h("span", { class: "notes-count", role: "status" }, icon("note"), words),
        button("Copy for Claude", "outline small", { onclick: copyNotes, "aria-description": "Paste it into the Claude session in this copy" }),
        command("/forge:board", false, BOARD_COPIED));
    }
    var answered = state.items.filter(function (one) { return unseen(one).length; });
    if (!answered.length) return null;
    return h("div", { class: "notes-cluster", key: "answers" },
      button([icon("spark"), phone() ? "Claude answered" : "Claude answered on " + count(answered.length, "card")], "outline small", {
        onclick: function () { openAnswer(answered[0].id); }
      }));
  }

  function openAnswer(id) {
    if (state.run) {
      var bundle = state.run.bundles.find(function (one) { return one.items.indexOf(id) >= 0; });
      if (bundle && ui.step === "run") openDrawer({ kind: "bundle", id: bundle.id }, null);
      else if (ui.step === "done") openDrawer({ kind: "notes" }, null);
      return;
    }
    if (ui.step === "decide") openItem(id, true);
    else go("decide", { item: id });
  }

  function topBar() {
    var cluster = state ? notesCluster() : null;
    return h("header", { class: "top" }, brand(),
      h("div", { class: "top-end" },
        cluster,
        state ? h("div", { class: "copy-name" + (cluster ? " yields" : ""), title: state.copy }, icon("branch"), h("span", null, state.copy)) : null,
        info("how", "How this board works", function () {
          return [
            h("p", null, "The board takes you through five steps. What's coming shows what the release brings. Decide asks only about the items that need you; the rest apply cleanly and are taken. Start shows what the migration takes and who merges. Then each bundle is a card that follows the work."),
            h("p", null, "Leave a note for Claude on any item, on what to keep intact or a question. Run /forge:board in the Claude session in this copy, or Copy for Claude and paste it there. /forge:board is a skill of the forge plugin. Claude answers on the item's card."),
            h("p", null, "Start hands any note still waiting to the session, and the session reads the rest before the migration finishes.")
          ];
        })));
  }

  function steps() {
    var names = [["coming", "What's coming"], ["decide", "Decide"], ["start", "Start"], ["run", "Running"], ["done", "Done"]];
    var at = state ? names.findIndex(function (one) { return one[0] === ui.step; }) : -1;
    var waits = state ? state.counts.undecided : 0;
    var closed = state && state.phase === "closed";
    return h("nav", { class: "steps", "aria-label": "The migration, step by step" }, h("ol", null, names.map(function (one, n) {
      var current = n === at && !closed;
      var badge = one[0] === "decide" && waits > 0 && !current;
      var past = !badge && (n < at || (closed && n === at));
      var linked = state && !current && n < 3 && (open() || state.phase === "handed");
      var content = [
        h("span", { class: "step-number" }, past ? icon("check") : n + 1),
        h("span", { class: "step-label" }, one[1]),
        badge ? h("span", { class: "step-count" }, h("span", { "aria-hidden": "true" }, waits), h("span", { class: "sr-only" }, ", " + itemsWait(waits))) : null,
        past ? h("span", { class: "sr-only" }, ", done") : null
      ];
      var className = "step" + (current ? " current" : past ? " done" : "") + (badge ? " waits" : "");
      return h("li", { key: one[0] }, linked ? stepLink(one[0], className, content) : h("span", { class: className, "aria-current": current ? "step" : null }, content));
    })));
  }

  function itemsWait(n) { return count(n, "item") + (n === 1 ? " waits" : " wait") + " for your decision"; }

  /* ---- What's coming ---- */

  function comingView() {
    var c = state.counts;
    var only = state.declined_only;
    var asks = deciding();
    var left = c.undecided;
    var returned = "Release " + state.from + " brought in.";
    var required = state.items.filter(function (one) { return one.group === "required"; }).map(nameOf);
    var kinds = [
      [c.structural, c.structural === 1 ? "Structural change" : "Structural changes"], [c["new"], c["new"] === 1 ? "New item" : "New items"],
      [c.version, c.version === 1 ? "New version" : "New versions"], [c.patch, c.patch === 1 ? "Patch only" : "Patches only"]
    ].filter(function (one) { return one[0] > 0; });
    var title = left ? count(left, "item") + (left === 1 ? " needs" : " need") + " your decision"
      : asks.length ? "You decided on " + (asks.length === 1 ? "the one item" : "all " + asks.length + " items") : "Nothing needs your decision";
    var toStart = !asks.length && !required.length;
    return h("div", { class: "column", key: "coming" },
      h("div", null,
        h("h1", { class: "title", tabindex: "-1" }, only ? "Take back what you declined" : "Bring Release " + state.to + " into your copy"),
        h("p", { class: "lead wrap" }, state.company + " owns Release " + state.to + ". ",
          only ? (state.items.length === 1 ? "Your copy declined this item before. Take it back, or leave it declined. " : "Your copy declined these items before. Take one back, or leave them declined. ") : null,
          "Your copy is at " + state.version + ", with " + returned,
          only ? null : " The migration takes it to " + state.next_version + ", with Release " + state.to + " brought in.")),
      kinds.length > 1 ? h("dl", { class: "figures" }, [[c.items, c.items === 1 ? "Item" : "Items"]].concat(kinds).map(function (one) {
        return h("div", { class: "figure" }, h("dt", null, one[1]), h("dd", null, number(one[0])));
      })) : null,
      h("section", { class: "box" + (left ? " attention" : "") },
        h("h2", { class: "box-title" }, icon(left ? "notice" : "check"), title),
        asks.length ? h("p", { class: "wrap" }, whyAsked(asks)) : null),
      required.length || c.clean || (only && state.support.level !== "full") ? h("ul", { class: "lines" },
        required.length ? h("li", null, icon("check"), h("span", { class: "wrap" }, list(required) + (required.length === 1 ? " is a structural change. It lands first, and the rest waits for it." : " are structural changes. They land first, and the rest waits for them."))) : null,
        c.clean ? h("li", null, icon("check"), c.clean === 1 ? "1 item applies cleanly and starts taken." : number(c.clean) + " items apply cleanly and start taken.") : null,
        only && state.support.level !== "full" ? h("li", null, icon("shield"), "Taking every declined item brings back full support from Velta.") : null) : null,
      h("div", { class: "actions" }, stepLink(toStart ? "start" : "decide", "button primary", [left ? "Decide on " + count(left, "item") : toStart ? "Continue to Start" : "Review your choices", icon("right")])));
  }

  function whyAsked(asks) {
    var before = asks.filter(function (one) { return one.declined_last; }).map(nameOf);
    var rest = asks.filter(function (one) { return !one.declined_last; });
    var touch = rest.filter(function (one) { return one.touches; }).map(nameOf);
    var blind = rest.filter(function (one) { return !one.touches && one.unchecked; }).map(nameOf);
    var said = [];
    if (touch.length) said.push(list(touch) + (touch.length === 1 ? " touches" : " touch") + " code you changed.");
    if (blind.length) said.push(list(blind) + " could not be checked against your changes.");
    if (before.length) said.push("You declined " + list(before) + " last time.");
    return said.join(" ");
  }

  /* ---- Decide ---- */

  function flagOf(one) {
    if (unseen(one).length) return ["spark", "Claude answered", "ink"];
    if (one.group !== "required" && !one.choice) {
      if (one.touches) return ["alert", "Touches your code, " + count(one.touches.lines, "line"), "accent"];
      if (one.unchecked) return ["alert", "Not checked against your code", "accent"];
      if (one.declined_last) return ["past", "Declined last time", "accent"];
      return ["notice", "Waits for your decision", "accent"];
    }
    if (one.auto) return ["link", (one.choice === "decline" ? "Declined with " : "Taken with ") + nameOf(one.auto), ""];
    if (one.group === "required") return null;
    if (one.choice === "decline") return ["cross", "Declined", ""];
    return one.group === "clean" ? null : ["check", "Taken", ""];
  }

  function row(one) {
    var flag = flagOf(one);
    var waits = waiting(one).length;
    return h("li", { key: one.id }, h("button", {
      type: "button", id: "row-" + one.id, class: "row" + (one.choice === "decline" ? " declined" : "") + (ui.flash[one.id] ? " flash" : ""),
      "aria-current": ui.item === one.id ? "true" : null, "aria-controls": "pane", onclick: function () { openItem(one.id); }
    },
      h("span", { class: "row-name" }, h("span", null, nameOf(one)),
        waits ? h("span", { class: "row-notes" }, icon("note"), waits, h("span", { class: "sr-only" }, waits === 1 ? " note waits for Claude" : " notes wait for Claude")) : null),
      h("span", { class: "row-kind" }, h("span", null, KINDS[one.kind] || one.kind), h("span", { class: "mono" }, one.range)),
      flag ? h("span", { class: "flag " + flag[2] }, icon(flag[0]), h("span", { class: "wrap" }, flag[1]), flag[0] === "spark" ? h("span", { class: "dot" }) : null) : null));
  }

  function decideView() {
    var asks = deciding();
    var required = state.items.filter(function (one) { return one.group === "required"; });
    var clean = state.items.filter(function (one) { return one.group === "clean"; });
    var left = undecided().length;
    var one = ui.item && item(ui.item);
    var showList = !phone() || !ui.pane || !one;
    return h("div", { class: "decide", key: "decide" },
      showList ? h("section", { class: "panel", key: "list", "aria-label": "Items" },
        h("div", { class: "panel-head" }, h("h1", { tabindex: "-1" }, "Needs your decision"),
          asks.length ? h("span", { class: "muted" }, asks.length - left + " of " + asks.length + " decided") : null),
        h("div", { class: "list scroll" },
          asks.length ? h("ul", null, asks.map(row)) : h("p", { class: "list-label" }, "Nothing waits for your decision."),
          required.length ? h("div", { class: "list-end" }, h("h2", { class: "list-label" }, icon("lock"), "Required, lands first"), h("ul", null, required.map(row))) : null),
        clean.length ? cleanGroup(clean) : null,
        h("div", { class: "panel-foot" },
          left ? h("p", { class: "state-line accent", id: "left" }, icon("notice"), itemsWait(left))
            : h("p", { class: "state-line", id: "left" }, icon("check"), asks.length ? (asks.length === 1 ? "The one item is decided" : "All " + asks.length + " items decided") : "Nothing to decide"),
          button(["Continue", icon("right")], "primary", { disabled: left > 0, "aria-describedby": "left", onclick: function () { go("start"); } }))) : null,
      !phone() || !showList ? h("aside", { class: "panel", id: "pane", key: "pane", tabindex: "-1", "aria-label": one ? nameOf(one) : "Item" }, one ? pane(one) : h("div", { class: "empty" },
        icon("layers"),
        h("h2", null, asks.length ? "No item is open" : "Every item applies cleanly" + (state.counts.declined ? "" : " and is taken")),
        h("p", null, "Open one in the list to read it, or to decline it."))) : null);
  }

  function cleanGroup(clean) {
    var declined = clean.filter(function (one) { return one.choice === "decline"; }).length;
    var words = (clean.length === 1 ? "1 item applies cleanly, " : number(clean.length) + " items apply cleanly, ")
      + (declined ? number(declined) + " declined" : clean.length === 1 ? "taken" : "all taken");
    var reply = clean.some(function (one) { return unseen(one).length; });
    return h("div", { class: "clean" },
      h("button", {
        type: "button", class: "clean-toggle", "aria-expanded": ui.clean ? "true" : "false", "aria-controls": ui.clean ? "clean" : null,
        onclick: function () {
          ui.clean = !ui.clean;
          if (!ui.clean && ui.item && item(ui.item).group === "clean") ui.item = firstItem();
          render();
        }
      }, icon("done"), h("span", null, words), reply && !ui.clean ? h("span", { class: "dot", role: "img", "aria-label": "New answer from Claude" }) : null, icon("down", "chevron")),
      ui.clean ? h("div", { class: "scroll", id: "clean" }, h("ul", null, clean.map(row))) : null);
  }

  function pane(one) {
    var locked = !open();
    var declined = one.choice === "decline";
    var next = undecided().find(function (other) { return other.id !== one.id; });
    var chosen = one.group === "decide" ? Boolean(one.choice) : declined;
    var falls = one.blocks.filter(function (other) { var it = item(other.id); return !it || it.choice !== "decline"; }).map(nameOf);
    var lead = one.blocks.map(function (other) { return item(other.id); }).find(function (it) { return it && it.required; });
    var hint = locked && !one.required ? "The board is with your Claude session" : null;
    var fixed = one.required ? "A required item cannot be declined by itself" : lead ? nameOf(lead) + " is required and needs it, so it cannot be declined" : hint;
    var range = one.range.indexOf(" to ") > 0 ? one.range + ", the newest in Release " + one.release
      : (one.kind === "new" ? "New, " : "") + one.version + (one.release ? ", in Release " + one.release : "");
    function choose(choice, blocked) { return function () { if (!blocked) decide(one.id, choice); }; }
    return [
      h("div", { class: "pane-head", key: "head-" + one.id }, h("div", { class: "pane-inner" },
        phone() ? h("button", { type: "button", class: "button quiet small back", onclick: closePane }, icon("left"), "All items") : null,
        h("div", { class: "pane-tags" }, h("span", { class: "tag line" }, KINDS[one.kind] || one.kind), h("span", { class: "wrap" }, one.component)),
        h("div", { class: "pane-title" }, h("h2", { tabindex: "-1" }, nameOf(one)),
          h("div", { class: "choices", role: "group", "aria-label": "Take or decline " + nameOf(one) },
            h("button", { type: "button", class: "choice", "aria-pressed": one.choice === "take" ? "true" : "false", "aria-disabled": hint || one.required ? "true" : null, "aria-description": hint, onclick: choose("take", hint || one.required) }, icon("check"), one.choice === "take" ? "Taken" : "Take"),
            h("button", { type: "button", class: "choice", "aria-pressed": declined ? "true" : "false", "aria-disabled": fixed ? "true" : null, "aria-description": fixed || (falls.length && !declined ? "Also declines " + list(falls) + ", which " + (falls.length === 1 ? "needs" : "need") + " it" : null), onclick: choose("decline", fixed) }, icon("cross"), declined ? "Declined" : "Decline"))),
        h("div", { class: "meta" }, h("span", null, icon("tag"), range), sizeText(one.size) ? h("span", null, icon("file"), sizeText(one.size) + " changed") : null),
        chosen && !locked ? h("div", { class: "next" }, button(next ? ["Next: " + nameOf(next), icon("right")] : state.counts.undecided ? null : ["Nothing else waits. On to Start", icon("right")], "outline small", { onclick: function () { if (next) openItem(next.id, true); else go("start"); } })) : null)),
      h("div", { class: "pane-body scroll", key: "body-" + one.id }, h("div", { class: "pane-inner" },
        h("div", { class: "stack" }, reasons(one)),
        brings(one),
        ties(one),
        declined ? reasonField(one, locked) : null,
        notesSection(one)))
    ];
  }

  function box(accent, iconName, title, extra, body) {
    return h("section", { class: "box" + (accent ? " attention" : "") }, h("h3", { class: "box-title" }, icon(iconName), h("span", { class: "wrap" }, title), extra), body);
  }

  function reasons(one) {
    var accent = one.group === "decide" && !one.choice;
    var boxes = [];
    if (one.group === "required") {
      boxes.push(box(false, "lock", "Structural change", info("structural", "Why it is required", function () {
        return h("p", null, "The rest of the upgrade is written against it, so it is taken with it.");
      }), [
        one.script ? h("p", null, "Ships as ", h("code", { class: "file" }, one.script), ". It renames in your own files, so your edits move with it.") : null,
        h("p", null, h("span", { class: "strong" }, "Required, never declined alone."), " It lands alone and first, and the rest waits for it."),
        h("p", { class: "muted" }, "To stay with what Release " + state.from + " brought in, close this board without starting.")
      ]));
    }
    if (one.touches) {
      var several = one.touches.files.length > 1;
      boxes.push(box(accent, "alert", "Touches " + count(one.touches.lines, "line") + " you changed", info("touches", "How your lines are kept", function () {
        return [h("p", null, "The session asks Velta Forge for the old and new text of this item, tells your lines apart and carries them across."), h("p", null, "None of your code leaves the copy.")];
      }), one.touches.files.map(function (file) {
        var what = sentence(file.what);
        return h("div", { class: "touch" }, h("code", { class: "file" }, file.path), what || several ? h("p", { class: "wrap" }, several ? count(file.lines, "line") + ". " : null, what) : null);
      })));
    }
    if (one.unchecked) {
      boxes.push(box(accent, "alert", "Not checked against your changes", null, [h("p", { class: "wrap" }, sentence(one.unchecked)), h("p", { class: "muted" }, "It may touch lines you changed, so it waits for your decision.")]));
    }
    if (one.declined_last) boxes.push(declinedBox(one, accent));
    if (!boxes.length) boxes.push(h("p", { class: "line" }, icon("check"), "Applies cleanly. It touches no line you changed."));
    return boxes;
  }

  function declinedBox(one, accent) {
    var last = one.declined_last;
    var since = last.since;
    var on = day(last.date);
    return box(accent, "past", "You declined " + nameOf(one) + (last.version ? " " + last.version : "") + (on ? " on " + on : " last time"), null, [
      last.reason ? h("blockquote", { class: "quote" }, last.reason) : null,
      last.worth ? h("p", { class: "wrap" }, h("span", { class: "strong" }, "Worth another look."), last.why ? " " + sentence(last.why) : null) : null,
      since.length ? [h("p", { class: "muted" }, "What changed since"), h("ul", { class: "plain" }, since.map(function (text) { return h("li", { class: "wrap" }, text); }))]
        : last.worth ? null : h("p", null, "Unchanged since you declined it.")
    ]);
  }

  function describe(step) {
    if (!step.described) return null;
    return step.bullets.length ? step.bullets : [step.line];
  }

  function brings(one) {
    var from = one.steps.map(function (step) { return step.kind; }).lastIndexOf("version");
    var newest = from < 0 ? one.steps : one.steps.slice(from);
    var words = (from >= 0 && describe(newest[0])) || newest.map(describe).filter(Boolean).pop();
    var expanded = Boolean(ui.details[one.id]);
    return h("section", null, h("h3", { class: "section-title" }, "What it brings"),
      words ? h("ul", { class: "brings" }, words.slice(0, 3).map(function (text) { return h("li", null, icon("check"), h("span", { class: "wrap" }, text)); }))
        : h("p", { class: "undescribed" }, "Not described yet."),
      h("div", null, toggle(expanded ? "Fewer details" : "Details", expanded, function () { ui.details[one.id] = !expanded; render(); }, "details-" + one.id)),
      expanded ? details(one) : null);
  }

  function details(one) {
    var held = one.range.indexOf(" to ") > 0 ? one.range.split(" to ")[0] : null;
    var files = one.files;
    var all = ui.allFiles[one.id] || files.length <= 12;
    function part(title, body) { return h("section", null, h("h4", { class: "section-title" }, title), body); }
    function learned(label) {
      return one.learnings.filter(function (each) { return each.version === label; }).map(function (each) {
        return h("p", { class: "learned" }, "Learned: ", each.text);
      });
    }
    var labels = one.steps.map(function (step) { return step.label; });
    var loose = one.learnings.filter(function (each) { return labels.indexOf(each.version) < 0; });
    return h("div", { class: "details", id: "details-" + one.id },
      part("Versions", h("ol", { class: "versions" },
        held ? h("li", { class: "held" }, h("span", { class: "strong" }, held), h("span", { class: "muted" }, ", in your copy")) : null,
        one.steps.map(function (step) {
          var words = describe(step);
          return h("li", { class: step.kind === "patch" ? "patch" : "" },
            h("span", { class: "strong" }, step.label), step.release ? h("span", { class: "muted" }, ", in Release " + step.release) : null,
            !words ? h("p", { class: "undescribed" }, "Not described yet.") : words.length > 1 ? h("ul", { class: "bullets" }, words.map(function (text) { return h("li", null, text); })) : h("p", null, words[0]),
            learned(step.label));
        }))),
      loose.length ? part("Learned on the way", loose.map(function (each) { return h("p", null, each.text); })) : null,
      one.instructions ? part("How the session lands it", h("p", { class: "note-text" }, one.instructions)) : null,
      one.validations.length ? part("Checked after it lands", h("ul", { class: "bullets" }, one.validations.map(function (text) { return h("li", null, text); }))) : null,
      files.length ? part("Files it touches", [
        h("ul", { class: "files" }, (all ? files : files.slice(0, 12)).map(function (path) { return h("li", null, path); })),
        all ? null : button("Show all " + number(files.length) + " files", "outline small", { onclick: function () { ui.allFiles[one.id] = true; render(); } })
      ]) : null);
  }

  function ties(one) {
    var lines = [];
    var needs = one.needs.filter(function (need) { return need.where === "board"; });
    var missing = one.needs.filter(function (need) { return need.where === "missing"; });
    function bold(names) { return h("span", { class: "strong" }, list(names)); }
    function movedBy(ids) { return ids.map(function (other) { return item(other.id); }).filter(function (it) { return it && it.auto && it.auto.id === one.id; }).map(nameOf); }
    if (one.auto && one.choice === "decline") lines.push(["link", ["Declined with ", bold([nameOf(one.auto)]), ", which it needs. Taking it takes that one too."]]);
    else if (one.auto) lines.push(["link", ["Taken with ", bold([nameOf(one.auto)]), ", which needs it."]]);
    else if (needs.length) lines.push(["link", ["Needs ", bold(needs.map(nameOf)), "."]]);
    var also = one.choice === "take" && !one.auto ? state.items.filter(function (it) { return it.choice === "take" && it.auto && it.auto.id === one.id; }).map(nameOf) : [];
    if (also.length) lines.push(["check", ["Taking it also took ", bold(also), "."]]);
    if (missing.length) lines.push(["notice", ["Builds on ", bold(missing.map(nameOf)), ", which your copy does not hold."]]);
    if (one.group !== "required") {
      var gone = one.choice === "decline" ? movedBy(one.blocks) : [];
      if (gone.length) lines.push(["layers", ["Declining it also declined ", bold(gone), "."]]);
      else if (!one.blocks.length && !one.held_by.length) lines.push(["layers", ["No other item needs it, so declining it blocks nothing."]]);
      else if (one.blocks.length && one.choice !== "decline") lines.push(["layers", ["Needed by ", bold(one.blocks.map(nameOf)), one.blocks.length === 1 ? ". Declining it declines that too." : ". Declining it declines those too."]]);
      if (one.held_by.length) lines.push(["layers", [bold(one.held_by.map(nameOf)), " in your copy " + (one.held_by.length === 1 ? "builds" : "build") + " on it. ",
        one.kind === "new" ? "Without it, Velta supports your copy at the day rate." : "Declining it keeps the version your copy holds."]]);
    }
    return lines.length ? h("ul", { class: "lines" }, lines.map(function (line) { return h("li", null, icon(line[0]), h("span", { class: "wrap" }, line[1])); })) : null;
  }

  function reasonField(one, locked) {
    var id = "reason-" + one.id;
    return h("section", { key: "reason" }, h("h3", { class: "section-title" }, h("label", { "for": id }, "Why you decline it")),
      h("textarea", {
        id: id, key: id, class: "field", rows: "2", maxlength: "2000", placeholder: "Optional, for your record", "aria-describedby": id + "-hint", readonly: locked,
        value: one.id in ui.reasons ? ui.reasons[one.id] : one.reason || "",
        oninput: function (event) { ui.reasons[one.id] = event.target.value; },
        onblur: onLeave(id, function () { saveReason(one.id); })
      }),
      h("div", { class: "field-foot" }, h("span", { id: id + "-hint" }, "Kept with the decline in .forge/items.yml.")));
  }

  function thread(one, still) {
    var mine = one.notes.filter(function (note) { return note.who === "you"; });
    var ids = mine.map(function (note) { return note.id; });
    function reply(note) {
      var fresh = ui.fresh[note.id] || !note.seen;
      return h("li", { key: note.id, class: "note reply" + (fresh ? " fresh" : "") },
        h("p", { class: "note-head" }, icon("spark"), "Claude", fresh ? h("span", { class: "new" }, "New") : null), h("p", { class: "note-text" }, note.text));
    }
    var rows = [];
    mine.forEach(function (note) {
      var waits = note.status === "waiting";
      if (!still && note.id in ui.edits) rows.push(editor(note));
      else rows.push(h("li", { key: note.id, class: "note" + (waits ? " waiting" : "") }, h("p", { class: "note-text" }, note.text),
        h("div", { class: "note-foot" }, h("span", null, waits ? "Waits for Claude" : "Read by Claude"),
          waits && !still ? [
            h("button", { type: "button", id: "change-" + note.id, "aria-label": "Edit the note", onclick: function () { editNote(one.id, note); } }, "Edit"),
            h("button", { type: "button", "aria-label": "Delete the note", onclick: function () {
              write("/api/note/remove", { id: note.id }).then(function (gone) { var field = byId("note-" + one.id); if (gone && field) field.focus(); });
            } }, "Delete")
          ] : null)));
      one.notes.forEach(function (other) { if (other.who === "claude" && other.answers === note.id) rows.push(reply(other)); });
    });
    one.notes.forEach(function (other) { if (other.who === "claude" && ids.indexOf(other.answers) < 0) rows.push(reply(other)); });
    return rows.length ? h("ul", { class: "thread" }, rows) : null;
  }

  function editor(note) {
    var id = "editor-" + note.id;
    return h("li", { id: id, key: id, class: "note waiting", onfocusout: onLeave(id, function () { saveEdit(note.id); }) },
      h("textarea", {
        id: "edit-" + note.id, class: "field", rows: "2", maxlength: "4000", "aria-label": "Your note",
        value: ui.edits[note.id].text,
        oninput: function (event) { ui.edits[note.id].text = event.target.value; }
      }),
      /* A press on a button leaves the focus in the field. Safari would drop it, and that saves the edit. */
      h("div", { class: "note-foot", onmousedown: function (event) { event.preventDefault(); } }, h("span", null, note.status === "waiting" ? "Waits for Claude" : "Read by Claude. Your change goes out as a new note."),
        h("button", { type: "button", onclick: function () { endEdit(note.id, true); } }, "Cancel"),
        h("button", { type: "button", onclick: function () { saveEdit(note.id, true); } }, "Save")));
  }

  function composer(id) {
    var field = "note-" + id;
    return [
      h("textarea", {
        id: field, key: field, class: "field", rows: "2", maxlength: "4000", placeholder: "What to keep intact, or a question", "aria-describedby": field + "-hint",
        value: ui.notes[id] || "",
        oninput: function (event) {
          var had = Boolean((ui.notes[id] || "").trim());
          ui.notes[id] = event.target.value;
          if (had !== Boolean(event.target.value.trim())) render();
        },
        onblur: onLeave(field, function () { saveNote(id); })
      }),
      h("div", { class: "field-foot" }, h("span", { id: field + "-hint" }, "Claude answers here."),
        (ui.notes[id] || "").trim() ? button("Add note", "outline small", { onclick: function () { saveNote(id, true); } }) : null)
    ];
  }

  function notesSection(one) {
    return h("section", { key: "notes" }, h("h3", { class: "section-title" }, h("label", { "for": "note-" + one.id }, "Notes for Claude")), thread(one, false), composer(one.id));
  }

  /* ---- Start ---- */

  function startView() {
    if (state.phase === "closed") return closedView();
    if (state.counts.items > 0 && state.counts.taken === 0 && !state.counts.undecided) return leaveView();
    var cost = state.cost;
    var settings = state.settings;
    var handed = state.phase === "handed";
    var left = state.counts.undecided;
    var level = MERGE.find(function (one) { return one[0] === settings.merge; }) || MERGE[1];
    var bits = [];
    if (cost.declined) bits.push(number(cost.declined) + " declined");
    if (cost.undecided) bits.push(number(cost.undecided) + " to decide");
    function set(name, value) {
      var body = {};
      body[name] = value;
      write("/api/settings", body);
    }
    function line(label, detail, value, big, under) {
      return h("div", null, h("dt", null, label, detail ? h("small", { class: under ? "under" : null }, detail) : null), h("dd", { class: big ? "big" : null }, value));
    }
    var pace = "at most " + cost.at_once + " at once, " + (settings.workflows ? "on Velta's migration workflow" : "on subagents, which build slower")
      + (cost.confirmations ? ", with about 10 minutes for " + (cost.confirmations === 1 ? "the merge you confirm" : "each of the " + cost.confirmations + " merges you confirm") : "");
    return h("div", { class: "card wide", key: "start" },
      h("div", { class: "half" },
        h("h1", { tabindex: "-1" }, "Start your migration"),
        h("h2", { class: "section-title" }, "What the migration takes"),
        cost.items ? [
          h("dl", { class: "cost" },
            line("Items taken", bits.length ? bits.join(", ") : "of " + number(state.counts.items), number(cost.items)),
            line("Pull requests", "one per bundle", number(cost.pull_requests)),
            cost.files ? line("Files edited", cost.lines ? count(cost.lines, "line") + " changed" + (cost.unsized ? ", " + count(cost.unsized, "item") + " of unknown size left out" : "") : null, number(cost.files)) : null,
            line("CI runs", "two per pull request", number(cost.ci_runs)),
            cost.minutes ? line("Estimated duration", pace, "About " + cost.minutes + " minutes", true, true) : null),
          cost.bundles.length ? [
            toggle(ui.bundles ? "Hide the bundles" : "How the " + count(cost.bundles.length, "bundle") + (cost.bundles.length === 1 ? " is" : " are") + " formed", ui.bundles, function () { ui.bundles = !ui.bundles; render(); }, "bundles"),
            ui.bundles ? h("ol", { class: "bundles", id: "bundles" }, cost.bundles.map(function (bundle, n) { return bundleLine(bundle, n, cost.bundles); })) : null
          ] : null
        ] : h("p", { class: "option-text" }, "Nothing is taken yet. Once you take " + (state.counts.items === 1 ? "the" : "an") + " item, this shows the pull requests, files, CI runs and time it takes.")),
      h("div", { class: "half" },
        h("fieldset", { disabled: handed }, h("legend", null, "Who merges"),
          MERGE.map(function (one) {
            return h("label", { class: "option", key: one[0] },
              h("input", { type: "radio", name: "merge", value: one[0], checked: one[0] === settings.merge, "aria-describedby": one[0] === settings.merge ? "level" : null, onchange: function () { set("merge", one[0]); } }),
              h("span", null, one[1], one[0] === "open" ? h("span", { class: "tag fill" }, "Default") : null));
          }),
          h("p", { class: "option-text", id: "level" }, level[2])),
        h("fieldset", { disabled: handed }, h("legend", null, "How it runs"),
          swtch("workflows", "Velta's migration workflow", settings.workflows, settings.workflows ? "On the workflow definitions Velta ships." : "Off. The same migration runs on subagents, which build slower.", "Recommended", set),
          swtch("reports", "Reports to Velta", settings.reports, settings.reports ? "A finding the session fixes goes to Velta. No client code is sent." : "Off. A finding the session fixes stays in your copy.", null, set)),
        h("div", { class: "finish" },
          handed ? h("div", { class: "handed", id: "handed", tabindex: "-1" }, h("h2", null, h("span", { class: "spin" }), "Handed to your Claude session."),
            h("p", { class: "muted small" }, "Your choices are locked until the session takes it from here or hands the board back. Follow it there."))
          : [
            state.session && state.session.line ? h("div", { class: "held-line", role: "note" }, icon("terminal"), h("p", { class: "wrap" }, h("span", { class: "sr-only" }, "From your Claude session: "), state.session.line)) : null,
            left ? h("p", { class: "state-line accent" }, icon("notice"), h("span", null, h("span", { id: "blocked" }, itemsWait(left) + "."), " ", stepLink("decide", "link", "Back to Decide")))
              : h("p", { class: "state-line", id: "blocked" }, icon("check"), "Nothing in your copy changes before you start." + (state.notes.waiting ? " Start hands your " + (state.notes.waiting === 1 ? "note" : number(state.notes.waiting) + " notes") + " to Claude." : "")),
            h("div", { class: "actions" },
              button([icon("play"), "Start migration"], "primary", { disabled: left > 0, "aria-describedby": "blocked", "aria-description": left ? null : "Hands your choices to the Claude session", onclick: start }),
              support())
          ],
          handed ? support() : null,
          state.support.level === "full" ? null : h("p", { class: "muted small" }, "Taking every declined item is the way back to full support."))));
  }

  /* One hand-over at a time: a second click while the first is on its way does nothing.
     Start and Close lock the fields, so what is still typed in one is saved first. */
  function handOver(path, then) {
    if (handing) return;
    handing = true;
    flush(true);
    write(path, {}).then(function (saved) {
      handing = false;
      if (saved) then();
    });
  }
  var handing = false;

  function start() {
    handOver("/api/start", function () {
      var note = byId("handed");
      if (note) note.focus();
    });
  }

  function swtch(name, label, on, text, tag, set) {
    return h("label", { class: "option tall", key: name },
      h("input", { type: "checkbox", role: "switch", checked: Boolean(on), "aria-describedby": name + "-text", "aria-label": label, onchange: function (event) { set(name, event.target.checked); } }),
      h("span", null, label, tag ? h("span", { class: "tag fill" }, tag) : null, h("small", { id: name + "-text" }, text)));
  }

  function bundleLine(bundle, n, all) {
    var names = bundleItems(bundle).map(nameOf);
    var after = bundle.needs.map(function (id) { return all.findIndex(function (one) { return one.id === id; }) + 1; }).filter(Boolean);
    return h("li", null, h("span", { "aria-hidden": "true" }, n + 1), h("div", null, h("span", { class: "strong" }, bundle.title),
      h("p", null, sentence(bundle.why || list(names)), after.length ? " After " + (after.length === 1 ? "bundle " : "bundles ") + list(after) + "." : null)));
  }

  function support() {
    var full = state.support.level === "full";
    return h("span", { class: "support" }, icon(full ? "shield" : "alert"), full ? "Full support from Velta" : "Velta support at the day rate",
      info("support", "What support covers", function () {
        return full ? h("p", null, "Every item you take has what it builds on.") : [
          h("p", null, "Some items in your copy, or on their way to it, build on one it neither holds nor takes."),
          h("ul", null, state.support.gaps.map(function (gap) { return h("li", { class: "wrap" }, nameOf(gap) + " builds on " + nameOf(gap.needs) + "."); }))
        ];
      }));
  }

  function stays() { return "Your copy stays at " + state.version + ", with Release " + state.from + " brought in."; }

  function supportLine() {
    return h("p", { class: "muted small", key: "support" }, state.support.level === "full" ? "Your copy keeps full support, since every item it holds has what it builds on."
      : "Until then, Velta supports your copy at the day rate. Taking every declined item is the way back to full support.");
  }

  function leaveView() {
    var one = state.items.length === 1;
    return h("div", { class: "card narrow", key: "leave" },
      h("h1", { tabindex: "-1" }, one ? "Leave it declined" : "Leave them declined"),
      h("p", { class: "lead wrap" }, "You declined " + (state.items.length > 4 ? "every item" : list(state.items.map(nameOf))) + ", so there is nothing to start. " + stays()),
      h("ul", { class: "declines" }, state.items.map(function (each) {
        return h("li", { key: each.id }, icon("cross"), h("div", null, h("span", { class: "strong" }, nameOf(each)),
          h("p", null, each.reason || (each.auto ? "Declined with " + nameOf(each.auto) + ", which it needs." : "No reason given."))));
      })),
      h("p", { class: "muted small" , key: "record" }, one ? "Closing the board records the decline again in .forge/items.yml. It comes back on this board whenever you run /forge:bump."
        : "Closing the board records each decline again in .forge/items.yml. They come back on this board whenever you run /forge:bump."),
      supportLine(),
      h("div", { class: "actions" },
        button([icon("check"), "Close the board"], "primary", { onclick: function () { handOver("/api/close", focusHeading); } }),
        stepLink("decide", "button quiet", [icon("left"), "Back to Decide"])));
  }

  function closedView() {
    var one = state.items.length === 1;
    var reasoned = state.items.filter(function (each) { return each.reason; }).length;
    return h("div", { class: "card narrow", key: "closed" },
      h("h1", { tabindex: "-1" }, "The board is closed"),
      h("p", { class: "lead wrap" }, (state.items.length > 4 ? "Every item stays" : list(state.items.map(nameOf)) + (one ? " stays" : " stay")) + " declined, and the session records it in .forge/items.yml"
        + (reasoned === state.items.length ? (one ? " with your reason. " : " with your reasons. ") : ". ") + stays()),
      h("p", { class: "muted small" }, "Run /forge:bump to open the board again. A declined item always comes back on it."),
      supportLine(),
      h("div", { class: "actions" }, command("/forge:bump"),
        button("Changed your mind? Open it again", "quiet small", { onclick: function () { handOver("/api/reopen", focusHeading); } })));
  }

  /* ---- Running ---- */

  function bundleItems(bundle) { return bundle.items.map(item); }
  function findBundle(id) { return state.run ? state.run.bundles.find(function (one) { return one.id === id; }) || null : null; }
  function touchedLines(bundle) { return bundle.touches ? bundle.touches.lines : 0; }

  function sizeLine(bundle) {
    var its = bundleItems(bundle);
    var bits = its.length === 1 ? [KINDS[its[0].kind] || "1 item"] : Object.keys(KIND_WORDS).map(function (kind) {
      var n = its.filter(function (one) { return one.kind === kind; }).length;
      return n && count(n, KIND_WORDS[kind], kind === "patch" ? "patches" : null);
    }).filter(Boolean);
    if (sizeText(bundle.size)) bits.push(sizeText(bundle.size));
    return bits.join(", ");
  }

  function whyWaits(bundle) {
    if (bundle.waits_because) return sentence(bundle.waits_because);
    if (bundle.stage === "failed") return "It failed. The Claude session says why.";
    var lines = touchedLines(bundle);
    return lines ? "It touches " + count(lines, "line") + " you changed, so it waits for you to confirm it." : "It waits for you to merge it.";
  }

  function logLines(id) {
    return state.run.log.filter(function (one) { return !id || one.bundle === id; })
      .map(function (one, n) { return { at: one.at, text: one.text, n: n }; })
      .sort(function (a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || b.n - a.n; });
  }

  function live() {
    var last = logLines()[0];
    return !offline && last && Date.now() - Date.parse(last.at) < 5 * 60000;
  }

  function mergeMenu() {
    var level = MERGE.find(function (one) { return one[0] === state.settings.merge; }) || MERGE[1];
    pops.merge = {
      label: "Who merges", menu: true,
      content: function () {
        return MERGE.map(function (one) {
          var on = one[0] === state.settings.merge;
          return h("button", {
            type: "button", class: "menu-item", role: "menuitemradio", "aria-checked": on ? "true" : "false",
            onclick: function () { closePop(true); if (!on) write("/api/settings", { merge: one[0] }); }
          }, on ? icon("check") : h("span"), h("b", null, one[1]), h("small", null, one[2]));
        });
      }
    };
    return h("div", { class: "run-merge" }, h("button", {
      type: "button", class: "menu-button", "aria-haspopup": "menu", "aria-expanded": ui.pop && ui.pop.name === "merge" ? "true" : "false",
      onclick: function (event) { togglePop("merge", event); }
    }, h("span", { class: "muted" }, "Who merges"), level[1], icon("down")));
  }

  function runView() {
    var run = state.run;
    var newest = logLines()[0];
    var ran = Math.round((Date.now() - Date.parse(run.started)) / 60000);
    var time = run.minutes_left ? "About " + count(run.minutes_left, "minute") + " left" : ran > 0 ? "Running for " + count(ran, "minute") : null;
    var lane = ui.lane || (run.waiting ? "you" : (LANES.find(function (one) { return one[0] !== "merged" && inLane(one[0]).length; }) || LANES[4])[0]);
    var drawer = ui.drawer && drawerView();
    return [
      h("div", { class: "run-bar", key: "bar" },
        h("div", null, h("h1", { tabindex: "-1" }, state.declined_only ? "Bringing back what you declined" : "Bringing Release " + state.to + " into your copy"),
          newest ? h("button", { type: "button", class: "log-line", id: "log-line", "aria-description": "Shows everything the session did", onclick: function () { openDrawer({ kind: "log" }, "log-line"); } }, icon("terminal"), h("span", null, newest.text)) : null),
        h("div", null,
          h("div", { class: "progress-line" }, h("span", { class: "strong" }, run.merged + " of " + run.total + " merged"), time ? h("span", null, time) : null,
            run.waiting ? h("button", { type: "button", class: "wait-chip", onclick: showNeedsYou }, icon("person"), run.waiting === 1 ? "1 waits for you" : run.waiting + " wait for you")
              : live() ? h("span", { class: "live" }, "Live") : null),
          h("progress", { class: "progress", max: String(run.total || 1), value: run.merged, "aria-label": "Bundles merged" })),
        mergeMenu()),
      phone() && !drawer ? h("div", { class: "tabs", role: "tablist", "aria-label": "Columns", key: "tabs", onkeydown: tabKeys }, LANES.map(function (one) {
        var held = inLane(one[0]).length;
        var on = one[0] === lane;
        return h("button", { type: "button", role: "tab", id: "tab-" + one[0], class: one[0] === "you" && held ? "attention" : "", "aria-selected": on ? "true" : "false", "aria-controls": "lane-" + one[0], tabindex: on ? "0" : "-1", onclick: function () { ui.lane = one[0]; render(); } },
          h("b", null, held), h("span", null, one[1]));
      })) : null,
      h("div", { class: "board" + (drawer ? " with-drawer" : ""), key: "board" },
        phone() && drawer ? null : LANES.filter(function (one) { return !phone() || one[0] === lane; }).map(function (one) { return laneView(one, Boolean(drawer)); }),
        drawer)
    ];
  }

  function tabKeys(event) {
    var at = LANES.findIndex(function (one) { return "tab-" + one[0] === document.activeElement.id; });
    var to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: LANES.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    ui.lane = LANES[(to + LANES.length) % LANES.length][0];
    render();
    byId("tab-" + ui.lane).focus();
  }

  function showNeedsYou() {
    ui.lane = "you";
    ui.drawer = null;
    render();
    var first = document.querySelector("#lane-you .bundle-title");
    if (first) first.focus();
  }

  function inLane(column) { return state.run.bundles.filter(function (one) { return one.column === column; }); }

  function laneView(lane, folded) {
    var column = lane[0];
    var held = inLane(column);
    var full = held.length > 0;
    if (folded && (!full || column === "merged")) {
      return h("section", { class: "lane rail", key: column }, h("button", { type: "button", class: "rail-button", "aria-label": lane[1] + ", " + held.length + ". Close the card to show the column", onclick: closeDrawer }, lane[1], h("span", null, held.length)));
    }
    return h("section", { class: "lane" + (full ? " full" : "") + (column === "you" && full ? " attention" : ""), key: column, id: "lane-" + column, role: phone() ? "tabpanel" : null, "aria-labelledby": phone() ? "tab-" + column : "head-" + column },
      h("div", { class: "lane-head" }, h("h2", { id: "head-" + column }, lane[1]), h("span", { class: "lane-count" }, held.length),
        column === "you" ? info("waits", "What waits here", function () {
          return [h("p", null, WAITS[state.settings.merge] || WAITS.open), h("p", null, "Check it on GitHub and merge it there, or choose a merge level that merges it.")];
        }) : null),
      h("div", { class: "lane-body scroll" }, full ? cards(column, held) : h("p", { class: "muted" }, lane[2])));
  }

  function afterText(bundle) {
    var names = bundle.needs.map(findBundle).filter(function (one) { return one && one.stage !== "merged"; }).map(function (one) { return one.title; });
    return names.length ? "Starts once " + list(names) + (names.length === 1 ? " merges" : " merge") : "";
  }

  /* Queued cards that wait for the same thing say it once, above them. */
  function cards(column, held) {
    if (column !== "queued") return held.map(function (one) { return card(one, ""); });
    var groups = new Map();
    held.forEach(function (one) {
      var after = afterText(one);
      groups.set(after, (groups.get(after) || []).concat(one));
    });
    var shown = [];
    groups.forEach(function (group, after) {
      var shared = after && group.length > 1;
      if (shared) shown.push(h("p", { class: "lane-reason", key: "why-" + after }, icon("clock"), h("span", { class: "wrap" }, after)));
      group.forEach(function (one) { shown.push(card(one, shared ? "" : after)); });
    });
    return shown;
  }

  function flags(bundle) {
    var its = bundleItems(bundle);
    var found = [];
    var notes = its.reduce(function (sum, one) { return sum + waiting(one).length; }, 0);
    if (its.some(function (one) { return unseen(one).length; })) found.push(["spark", "Claude answered", "ink"]);
    if (bundle.finding && bundle.finding.status !== "fixed") found.push(["notice", "Reviewer finding, being fixed", ""]);
    if (touchedLines(bundle)) found.push(["alert", "Touches your code, " + count(touchedLines(bundle), "line"), ""]);
    if (bundle.finding && bundle.finding.status === "fixed") found.push(["check", "Reviewer finding fixed", ""]);
    if (notes) found.push(["note", count(notes, "note") + " for Claude", ""]);
    if (its.some(function (one) { return one.script; })) found.push(["terminal", "Renames in your files", ""]);
    return found.map(function (one) { return h("p", { class: "flag " + one[2] }, icon(one[0]), h("span", null, one[1])); });
  }

  function card(bundle, after) {
    var isOpen = Boolean(ui.drawer && ui.drawer.kind === "bundle" && ui.drawer.id === bundle.id);
    var id = "bundle-" + bundle.id;
    var title = h("button", { type: "button", class: "bundle-title", id: id, "aria-expanded": isOpen ? "true" : "false", onclick: function () { if (isOpen) closeDrawer(); else openDrawer({ kind: "bundle", id: bundle.id }, id); } }, bundle.title);
    var look = (isOpen ? " open" : "") + (ui.flash[bundle.id] ? " flash" : "");
    if (bundle.column === "merged") {
      return h("article", { class: "bundle merged" + look, key: bundle.id }, h("div", { class: "bundle-head" }, h("span", null, icon("check"), title), pullLink(bundle.pr)),
        h("p", { class: "bundle-size" }, sizeLine(bundle)), flags(bundle));
    }
    var you = bundle.column === "you";
    var moving = bundle.column === "running" || bundle.column === "review";
    return h("article", { class: "bundle" + look, key: bundle.id },
      h("div", { class: "bundle-head" }, title, pullLink(bundle.pr)),
      h("p", { class: "bundle-size" }, sizeLine(bundle)),
      you ? h("p", { class: "why" }, whyWaits(bundle), bundleItems(bundle).some(function (one) { return waiting(one).length; }) ? " Your note on it waits for Claude." : null) : null,
      moving ? [track(bundle), h("p", { class: "stage" }, bundle.stage in STAGES ? h("span", { class: "spin" }) : null, STAGES[bundle.stage] || bundle.stage)] : null,
      after ? h("p", { class: "flag" }, icon("clock"), h("span", { class: "wrap" }, after)) : null,
      flags(bundle),
      you ? mergeLink(bundle) : null);
  }

  function mergeLink(bundle) {
    var url = bundle.pr && webAddress(bundle.pr.url);
    if (!url) return null;
    return h("a", { class: "button outline small", href: url, target: "_blank", rel: "noopener noreferrer" }, icon("pull"), bundle.stage === "failed" ? "Open it on GitHub" : "Check and merge on GitHub", h("span", { class: "sr-only" }, ", " + bundle.title + ", opens in a new tab"));
  }

  function track(bundle) {
    var at = TRACK_AT[bundle.stage];
    return h("div", { class: "track", "aria-hidden": "true" }, TRACK.map(function (name, n) { return h("i", { class: n < at ? "past" : n === at ? "now" : null }); }));
  }

  function openDrawer(drawer, from) {
    opener = from;
    ui.drawer = drawer;
    ui.pop = null;
    hideTip();
    render();
    if (phone()) window.scrollTo(0, 0);
    var heading = document.querySelector(".drawer h2");
    if (heading) heading.focus({ preventScroll: true });
    markSeen();
  }

  function closeDrawer() {
    var back = opener;
    ui.drawer = null;
    render();
    var el = back && byId(back);
    if (el) el.focus();
  }

  function drawerShell(name, top, title, below, body) {
    return h("aside", { class: "drawer", key: "drawer-" + name, "aria-label": title },
      h("div", { class: "drawer-head" },
        h("div", { class: "drawer-top" }, top || h("span"), phone()
          ? h("button", { type: "button", class: "button quiet small", onclick: closeDrawer }, icon("cross"), "Close")
          : h("button", { type: "button", class: "close", "aria-label": "Close " + title, onclick: closeDrawer }, icon("cross"))),
        h("h2", { tabindex: "-1" }, title), below),
      h("div", { class: "drawer-body scroll" }, body));
  }

  function drawerView() {
    if (ui.drawer.kind === "log") {
      return drawerShell("log", null, "What the session did", null, h("div", { "aria-live": "polite" }, logView(logLines())));
    }
    if (ui.drawer.kind === "notes") {
      var noted = state.items.filter(function (one) { return one.notes.length; });
      return drawerShell("notes", null, "Notes and answers", null, noted.map(function (one) { return h("section", { key: one.id }, h("h3", { class: "section-title" }, nameOf(one)), thread(one, true)); }));
    }
    var bundle = findBundle(ui.drawer.id);
    if (!bundle) {
      ui.drawer = null;
      return null;
    }
    var you = bundle.column === "you";
    var merged = bundle.column === "merged";
    var its = bundleItems(bundle);
    var pick = its.some(function (one) { return one.id === ui.picked[bundle.id]; }) ? ui.picked[bundle.id] : its[0] && its[0].id;
    var finding = bundle.finding;
    var log = logLines(bundle.id);
    var after = afterText(bundle);
    var at = TRACK_AT[bundle.stage];
    return drawerShell(bundle.id, h("span", { class: you ? "accent" : null }, you ? "Needs you" : STAGES[bundle.stage] || bundle.stage), bundle.title,
      h("div", { class: "meta" }, bundle.branch ? h("span", { class: "mono wrap" }, bundle.branch) : null, pullLink(bundle.pr), h("span", null, sizeLine(bundle))),
      [
        you ? h("section", { class: "box attention" }, h("p", { class: "wrap" }, whyWaits(bundle)), bundle.pr && webAddress(bundle.pr.url) ? h("p", null, mergeLink(bundle)) : null) : null,
        after && bundle.column === "queued" ? h("p", { class: "line" }, icon("clock"), after + ".") : null,
        merged ? h("p", { class: "line" }, icon("check"), h("span", { class: "wrap" }, bundle.merged_by ? "Confirmed and merged by " + bundle.merged_by + "." : "Merged by itself" + (finding ? ", after the session fixed the reviewer's finding." : "."), touchedLines(bundle) ? " The session resolved the " + count(touchedLines(bundle), "line") + " you changed." : null))
          : at === undefined ? null : h("div", null, track(bundle), h("div", { class: "track-labels" }, TRACK.map(function (name, n) { return h("span", { class: n === at ? "now" : null }, n === 5 && you ? "Your merge" : name); }))),
        finding ? h("section", null, h("h3", { class: "section-title" }, "The pull request reviewer raised a finding"), h("p", { class: "wrap" }, finding.text),
          finding.status === "fixed" ? h("p", { class: "wrap" }, h("span", { class: "strong" }, "Fixed by the session."), finding.fix ? " " + sentence(finding.fix) : null) : h("p", { class: "muted" }, "The session is fixing it."),
          finding.status === "fixed" ? h("p", { class: "muted small" }, finding.reported ? "Reported to Velta." : "Not reported to Velta.") : null) : null,
        h("section", null, h("h3", { class: "section-title" }, count(its.length, "item") + " in this pull request"), its.map(function (one) {
          return h("div", { class: "drawer-item", key: one.id }, h("h4", null, h("span", { class: "wrap" }, nameOf(one)), one.range ? h("span", { class: "muted mono" }, one.range) : null),
            one.kind ? h("p", { class: "muted small" }, KINDS[one.kind] || one.kind) : null,
            one.touches ? one.touches.files.map(function (file) { return h("p", { class: "small" }, "Carries across your " + (file.lines === 1 ? "changed line" : number(file.lines) + " changed lines") + " in ", h("code", { class: "file" }, file.path)); }) : null,
            thread(one, merged));
        })),
        !merged && pick ? h("section", { key: "compose" }, h("h3", { class: "section-title" }, h("label", { "for": "note-" + pick }, "Notes for Claude")),
          its.length > 1 ? h("select", { class: "button outline small", "aria-label": "The item the note is about", value: pick, onchange: function (event) { ui.picked[bundle.id] = event.target.value; render(); } },
            its.map(function (one) { return h("option", { value: one.id }, nameOf(one)); })) : null,
          composer(pick)) : null,
        log.length ? h("section", null, h("h3", { class: "section-title" }, "What the session did here"), logView(log)) : null
      ]);
  }

  function logView(lines) {
    return lines.length ? h("ol", { class: "log" }, lines.map(function (one) { return h("li", { key: one.n }, h("time", { datetime: one.at }, clock(one.at)), h("span", null, one.text)); })) : h("p", { class: "muted" }, "Nothing yet.");
  }

  /* ---- Done ---- */

  function doneView() {
    var done = state.done;
    var run = state.run;
    var pulls = done.pulls;
    var declined = done.declined;
    var taken = done.taken;
    var alone = pulls.filter(function (one) { return !one.merged_by; }).length;
    var noted = state.items.some(function (one) { return one.notes.length; });
    var drawer = ui.drawer && ui.drawer.kind === "notes" ? drawerView() : null;
    var bits = ["Finished" + (run.finished ? " " + day(run.finished) : "") + (done.minutes ? " in about " + count(done.minutes, "minute") : "")];
    if (run.started_by) bits.push("started by " + run.started_by);
    function panel(title, n, extra, body) {
      return h("section", { class: "panel", key: title }, h("div", { class: "panel-head" }, h("h2", null, title), n === null ? null : h("span", { class: "muted" }, n), extra), h("div", { class: "panel-text scroll" }, body));
    }
    return [
      h("div", { class: "done-head", key: "head" }, h("span", { class: "tile" }, icon("check")),
        h("div", null, h("p", { class: "muted small wrap" }, bits.join(", ")),
          h("h1", { tabindex: "-1", class: "wrap" }, "Your copy is at " + done.version + ", with Release " + done.brought_in + " brought in"),
          state.declined_only ? h("p", { class: "muted small" }, "It took back what it declined before.") : null),
        noted ? button([icon("note"), "Notes and answers"], "outline small", { id: "open-notes", "aria-expanded": drawer ? "true" : "false", onclick: function () { if (drawer) closeDrawer(); else openDrawer({ kind: "notes" }, "open-notes"); } }) : null),
      h("div", { class: "finished" + (drawer ? " with-drawer" : ""), key: "done" },
        phone() ? drawer : null,
        panel("What happens next", null, null, [h("p", null, "In each project that follows this copy, run this to bring the new versions in."), command("/forge:bump", true)]),
        panel("Taken", taken.length, null, taken.length ? [h("p", { class: "muted small" }, "Each at the version Release " + done.brought_in + " holds."),
          h("ul", { class: "taken" }, taken.map(function (one) { return h("li", null, h("span", null, nameOf(one)), one.version ? h("span", { class: "mono muted" }, one.version) : null); }))] : h("p", { class: "muted small" }, "Nothing was taken.")),
        panel("Pull requests", pulls.length, null, [alone ? h("p", { class: "small" }, h("span", { class: "strong" }, alone), alone === 1 ? " merged by itself." : " merged by themselves.") : null,
          h("ul", { class: "sum" }, pulls.map(function (pull) {
            return h("li", null, h("div", { class: "pr-row" }, pullLink(pull), h("span", { class: "strong wrap" }, pull.title)), h("p", null, pull.merged_by ? "Merged by " + pull.merged_by : "Merged by itself"));
          }))]),
        panel("Declined", declined.length, declined.length ? info("declined", "What happens to a decline", function () {
          return [h("p", null, ".forge/items.yml keeps each decline and its reason."), h("p", null, "Each returns on the board marked declined last time, with what changed since.")];
        }) : null, declined.length ? [h("ul", { class: "sum" }, declined.map(function (one) {
          return h("li", null, h("span", { class: "strong wrap" }, nameOf(one)), h("p", null, one.reason ? ["Your reason: ", one.reason] : "No reason given."));
        })), h("p", { class: "muted small" }, "Run /forge:bump in this copy to take one back.")] : h("p", { class: "muted small" }, "Nothing was declined.")),
        phone() ? null : drawer)
    ];
  }

  /* ---- The page ---- */

  function gateView() {
    var stale = gate === "bad-key";
    return h("div", { class: "card narrow", key: "gate" },
      h("h1", { tabindex: "-1" }, "Open the address the session printed"),
      h("p", { class: "lead" }, stale ? "This page's key is no longer valid, since the board was stopped and opened again. The Claude session in your copy printed a new address for it."
        : "This address is missing the key that lets the page read your board. The Claude session in your copy printed the full address."),
      h("p", { class: "muted small" }, "No longer there? Run /forge:bump in the copy to open the board again. Your choices and notes are kept while your company owns the same release."),
      h("div", { class: "actions" }, command("/forge:bump")));
  }

  function typing() {
    return Object.keys(ui.edits).some(function (id) { return item(ui.edits[id].item) && ui.edits[id].text.trim() !== ui.edits[id].was; })
      || Object.keys(ui.notes).some(function (id) { return item(id) && ui.notes[id].trim(); }) || Object.keys(ui.reasons).some(function (id) {
      var one = item(id);
      return one && !state.run && ui.reasons[id].trim() !== (one.reason || "").trim();
    });
  }

  function savingBar() {
    var draft = state && typing();
    unsaved = unsaved && draft;
    if (gate || !(offline || unsaved)) return null;
    return h("div", { class: "bar", role: "status", key: "bar" }, icon("notice"), h("span", null, offline ? trouble || "The board's server is not answering." : null,
      draft ? " What you typed last is not saved yet, so keep this page open." : state && !trouble ? " Your choices and notes are saved." : null,
      !offline ? " It is saved once you leave its field." : trouble ? null : " Run /forge:board in your copy to bring the board back. This page then works again, unless the session prints another address."));
  }

  function render() {
    pops = {};
    var views = { coming: comingView, decide: decideView, start: startView, run: runView, done: doneView };
    var fixed = !gate && state && ["decide", "run", "done"].indexOf(ui.step) >= 0;
    var body = gate ? gateView() : state ? views[ui.step]() : null;
    patch(byId("app"), [h("div", { class: "frame" }, topBar(), steps(), savingBar(),
      h("main", { class: "main" + (fixed ? " fixed" : ""), "aria-busy": state || gate ? null : "true" }, body))]);
    document.querySelectorAll(".scroll").forEach(fade);
    renderPop();
    var names = { coming: "What's coming", decide: "Decide", start: "Start", run: "Running", done: "Done" };
    document.title = (gate || !state ? "" : (state.counts.undecided && ui.step !== "run" ? "(" + state.counts.undecided + ") " : "") + names[ui.step] + " - ") + "Migration board";
  }

  function fade(el) {
    el.classList.toggle("more", el.scrollHeight - el.clientHeight - el.scrollTop > 6);
  }

  /* The key arrives in the fragment, which no server sees, and leaves the address bar at once. */
  function readKey() {
    var found = /[#&]k=([^&]+)/.exec(location.hash);
    if (found) {
      key = decodeURIComponent(found[1]);
      try { sessionStorage.setItem(KEY, key); } catch (error) { /* the page still works until it is reloaded */ }
      history.replaceState(history.state, "", location.pathname + location.search);
    } else if (!key) {
      try { key = sessionStorage.getItem(KEY); } catch (error) { key = null; }
    }
    gate = key ? null : "no-key";
  }

  window.addEventListener("hashchange", function () { readKey(); render(); poll(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { poll(); if (state) { render(); markSeen(); } } });
  phoneQuery.addEventListener("change", function () { if (state) { follow(state); render(); } });
  setInterval(function () { if (state && ui.step === "run" && !document.hidden) render(); }, 30000);

  readKey();
  ui.step = stepFromPath();
  history.replaceState({ step: ui.step }, "", location.pathname);
  render();
  loop();
})();
