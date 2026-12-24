/* The migration board. It draws the state the board's server holds and sends what the developer decides.
   What a choice brings with it, what it blocks and what it takes is the server's to work out. */
(function (Board) {
  "use strict";

  var h = Board.dom.h;
  var draw = Board.dom.draw;
  var icon = Board.dom.icon;
  var roll = Board.dom.roll;
  var kbd = Board.dom.kbd;
  var number = Board.words.number;
  var count = Board.words.count;
  var list = Board.words.list;
  var sentence = Board.words.sentence;
  var day = Board.words.day;
  var clock = Board.words.clock;
  var sizeText = Board.words.sizeText;

  var KEY = "forge-board-key";
  var DRAFTS = "forge-board-drafts";
  var HEADER = "X-Forge-Board";
  var POLL_MS = 1500;

  /* ---- Words ---- */

  var STEPS = [["coming", "What's coming"], ["decide", "Decide"], ["start", "Start"], ["run", "Running"], ["done", "Done"]];
  var PATHS = { coming: "/", decide: "/decide", start: "/start", run: "/run", done: "/done" };
  var TABS = [["all", "All"], ["take", "Taken"], ["decline", "Declined"]];
  var KINDS = { structural: "Structural change", "new": "New item", version: "Notable change", patch: "Patch only" };
  var KIND_WORDS = { structural: "structural change", "new": "new item", version: "notable change", patch: "patch" };
  var KIND_ICONS = { structural: "structural", "new": "fresh", version: "version", patch: "patch" };
  var NATURES = { behaviour: "Behaviour", docs: "Comments and docs", settings: "Settings", formatting: "Formatting", "own-file": "Your own file" };
  var MERGE = [
    ["always", "Claude merges and resolves everything", "Every bundle merges itself once its checks pass, without waiting for the review. One that touches your code merges too, and the session works out how to migrate it."],
    ["open", "Claude merges when nothing is open", "A bundle merges itself once its checks pass and no review finding is open. One that touches your code waits for you to confirm it."],
    ["unchanged", "Claude merges only what is unchanged", "Only a bundle whose items landed exactly as Velta shipped them merges itself. The others wait for you to confirm them."],
    ["person", "A person always merges", "Every bundle waits for you to merge it."]
  ];
  var LANES = [
    ["queued", "Queued", "Nothing waits to start."],
    ["running", "Running", "Nothing runs right now."],
    ["review", "In review", "No pull request in review."],
    ["you", "Needs you", "Nothing waits for you."],
    ["merged", "Merged", "Nothing merged yet."]
  ];
  var STAGES = {
    queued: "Queued", building: "Building", "pr-open": "Pull request open", checks: "Checks running", review: "In review",
    waiting: "Waits for you", failed: "Failed", merged: "Merged", dropped: "Left out"
  };
  var TRACK = ["Queued", "Building", "Pull request", "Checks", "Review", "Merged"];
  var TRACK_AT = { queued: 0, building: 1, "pr-open": 2, checks: 3, review: 4, waiting: 5, merged: 6 };
  var HOW = [
    ["What's coming", "See what the release brings into your copy."],
    ["Decide", "Take or decline the items that need you. The rest is taken already."],
    ["Start", "Check what it takes, choose who merges, and start."],
    ["Running", "Follow each pull request. Merge what lands in Needs you."],
    ["Done", "Bring the new versions into the projects that follow this copy."]
  ];
  var KEYS = [["T", "Take"], ["D", "Decline"], ["J", "Next item"], ["K", "Previous item"], ["Z", "Undo"], ["?", "This window"]];
  var KEY_IN_HASH = /[#&]k=([^&]+)/;
  var NOT_SAVED = "That did not save. Try again.";
  var LOCKED = "Your choices are locked while your Claude session has the board.";
  var NO_CLIPBOARD = "The clipboard is not available here.";

  /* ---- What this page holds itself ---- */

  var state = null;
  var key = null;
  var gate = null;            // "no-key" or "bad-key": the address holds no key, or one the server refuses
  var offline = false;
  var trouble = null;         // what a server that does answer says is wrong with the board's files
  var missed = false;         // the server was away since the last good poll, so saves may have failed
  var unsaved = false;        // a save of typed text failed, so that text is on this page alone
  var ui = {
    step: "coming", way: "on", item: null, pane: false, finished: false, stay: null, linger: null, flow: {},
    tab: "all", clean: false, beside: null, shut: {}, opened: {}, details: {}, allFiles: {},
    lane: null, sheet: null, picked: {}, menu: null, howto: false, more: {},
    notes: {}, edits: {}, reasons: {}, kept: {}, fresh: {}
  };
  var phoneQuery = window.matchMedia("(max-width: 779px)");
  var wideQuery = window.matchMedia("(min-width: 1700px)");
  var calmQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function phone() { return phoneQuery.matches; }
  function calm() { return calmQuery.matches; }
  function byId(id) { return document.getElementById(id); }
  function item(id) { return state.items.find(function (one) { return one.id === id; }) || null; }
  function nameOf(one) { return one.name || one.id; }
  function open() { return state.phase === "deciding"; }
  function asked() { return state.items.filter(function (one) { return one.group === "decide"; }); }
  function undecided() { return asked().filter(function (one) { return !one.choice; }); }
  function unseen(one) { return one.notes.filter(function (note) { return note.who === "claude" && !note.seen; }); }
  function waiting(one) { return one.notes.filter(function (note) { return note.who === "you" && note.status === "waiting"; }); }
  function answers(one) { return one.notes.filter(function (note) { return note.who === "claude"; }); }
  function heldVersion(one) { return one.range.indexOf(" to ") > 0 ? one.range.split(" to ")[0] : null; }
  function mergeLevel() { return MERGE.find(function (one) { return one[0] === state.settings.merge; }) || MERGE[1]; }
  function whole(version) { return String(version).replace(/ /g, "\xa0"); }
  function webAddress(url) { return /^https?:\/\//i.test(url || "") ? url : null; }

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
        lockOut();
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
          markSeen();
          retryDiffs();
        }
      } else {
        lost(answer.data && answer.data.error);
      }
    }, function () { lost(); });
  }

  function lockOut() {
    gate = "bad-key";
    ui.sheet = null;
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

  /* A write answers with the new state; a refusal says why in words. Gives true once it is saved, false when the board
     refused it and null when the board did not answer. A quiet one is nobody's own doing, so its failure is not said. */
  function write(path, body, quiet) {
    var typed = Boolean(body && "text" in body);
    return call("POST", path, body || {}).then(function (answer) {
      if (answer.status === 200 && answer.data) {
        offline = false;
        trouble = null;
        take(answer.data);
        return true;
      }
      unsaved = unsaved || typed;
      if (refused(answer.status)) lockOut();
      else if (!quiet) say(answer.data && answer.data.error ? answer.data.error : NOT_SAVED, { alert: true });
      render();
      return false;
    }, function () {
      unsaved = unsaved || typed;
      lost();
      if (!quiet) say(NOT_SAVED, { alert: true });
      render();
      return null;
    });
  }

  function take(next) {
    var last = state;
    state = next;
    if (!last) settleDrafts();
    follow(last);
    if (last && last.run && next.run) announceMoves(last.run, next.run);
    if (last) announceAnswers(last);
    render();
    markSeen();
    keepEdits();
    loadDiffs();
    if (last && last.phase !== state.phase && open()) flush(false);
  }

  /* Keeps the open step in line with the phase: a run has no way back to Decide. */
  function follow(last) {
    var step = ui.step;
    if (state.phase === "running") step = "run";
    else if (state.phase === "done") step = "done";
    else if (state.phase === "closed") step = "start";
    else if (step === "run" || step === "done") step = "start";
    if (step !== ui.step) {
      ui.way = "on";
      ui.step = step;
      ui.sheet = null;
      history.replaceState({ step: step }, "", PATHS[step]);
    }
    if (ui.item && !item(ui.item)) {
      ui.item = null;
      ui.pane = false;
    }
    if (ui.finished && undecided().length) ui.finished = false;
    if (step === "decide" && !ui.item && !ui.finished && !phone()) ui.item = firstItem();
    if (last && last.phase !== state.phase) {
      ui.menu = null;
      dropUndo();
      announce({
        handed: "Handed to your Claude session.", deciding: "The session handed the board back. " + (state.session && state.session.line || ""),
        running: "The migration is running.", done: "The migration is done.", closed: "The board is closed."
      }[state.phase] || "");
    }
  }

  function firstItem() {
    var first = undecided()[0] || asked()[0];
    return first ? first.id : null;
  }

  function announceMoves(last, next) {
    var before = {};
    last.bundles.forEach(function (one) { before[one.id] = one.column; });
    announce(next.bundles.filter(function (one) { return before[one.id] && before[one.id] !== one.column; })
      .map(function (one) { return one.title + ", " + laneName(one.column); }).join(". "));
  }

  function announceAnswers(last) {
    var before = {};
    last.items.forEach(function (one) { before[one.id] = answers(one).length; });
    var fresh = state.items.filter(function (one) { return answers(one).length > (before[one.id] || 0); });
    if (fresh.length) announce("Claude answered on " + list(fresh.map(nameOf)) + ".");
  }

  function laneName(column) {
    var lane = LANES.find(function (one) { return one[0] === column; });
    return lane ? lane[1] : column;
  }

  /* ---- The comparisons: read once per item, and again only when the board's own change ---- */

  var diffs = { hash: null, items: {} };

  function loadDiffs() {
    if (ui.step !== "decide" || !ui.item) return;
    loadDiff(item(ui.item));
    var next = nextWaiting(ui.item);
    if (next) loadDiff(next);
  }

  function loadDiff(one) {
    if (!one || !one.touches || !one.touches.files.some(function (file) { return file.diff; })) return;
    if (diffs.hash !== state.diffs) diffs = { hash: state.diffs, items: {} };
    if (diffs.items[one.id]) return;
    var hash = diffs.hash;
    var held = diffs.items[one.id] = { files: null, failed: false, why: null };
    call("GET", "/api/diff?item=" + encodeURIComponent(one.id)).then(function (answer) {
      if (refused(answer.status)) lockOut();
      if (answer.status === 200 && answer.data && answer.data.diffs === hash) held.files = answer.data.files;
      else held.failed = true;
      if (answer.status === 409 && answer.data) held.why = answer.data.error;
      render();
    }, function () {
      held.failed = true;
      render();
    });
  }

  function retryDiffs() {
    for (var id in diffs.items) if (diffs.items[id].failed) delete diffs.items[id];
    render();
    loadDiffs();
  }

  /* ---- Messages ---- */

  var toasts = byId("toasts");
  var speaker = byId("announce");
  var messages = [];
  var messageSeq = 0;
  var spoken = [];

  function announce(text) {
    if (!text) return;
    spoken.push(text);
    if (spoken.length > 1) return;
    speaker.textContent = "";
    setTimeout(function () {
      speaker.textContent = spoken.join(" ");
      spoken = [];
    }, 60);
  }

  function plain(words) {
    return [].concat(words).map(function (one) { return typeof one === "object" ? one.kids.map(function (kid) { return kid.text; }).join("") : one; }).join("");
  }

  /* options: alert for what went wrong, back for what Undo does, which gives what its write gave, and typing where the
     focus goes to a field next, in which Z is a letter. */
  function say(words, options) {
    options = options || {};
    messageSeq += 1;
    var message = { id: messageSeq, words: words, alert: options.alert, back: options.back, stay: options.alert || options.back ? 8000 : 4800 };
    /* One message at a time, beside one for what went wrong. A plain one leaves an Undo that is still on offer alone. */
    messages = messages.filter(function (one) { return one.alert ? !message.alert : message.alert || (one.back && !message.back); }).concat(message);
    renderMessages();
    release(message);
    if (!message.alert) announce(plain(words) + (!message.back ? "" : options.typing ? " Press Escape and then Z to undo." : " Press Z to undo."));
  }

  /* A message stays while someone points at it or stands on its button. */
  function hold(message) { clearTimeout(message.timer); }
  function release(message) {
    hold(message);
    if (message.undoing || holdsFocus("toast-" + message.id)) return;
    message.timer = setTimeout(function () { dismiss(message); }, message.stay);
  }

  function dismiss(message) {
    var inside = holdsFocus("toast-" + message.id);
    hold(message);
    messages = messages.filter(function (one) { return one !== message; });
    renderMessages();
    if (!inside) return;
    if (message.from && message.from.isConnected) focusOn(message.from);
    else focusHeading();
  }

  function dropUndo() {
    messages.filter(function (one) { return one.back; }).forEach(dismiss);
  }

  function renderMessages() {
    draw(toasts, messages.map(function (one) {
      return h("div", {
        key: one.id, id: "toast-" + one.id, class: "toast" + (one.alert ? " alert" : ""), role: one.alert ? "alert" : null,
        onpointerenter: function () { hold(one); }, onpointerleave: function () { release(one); },
        onfocusin: function (event) {
          if (!event.currentTarget.contains(event.relatedTarget)) one.from = event.relatedTarget;
          hold(one);
        },
        onfocusout: function () { setTimeout(function () { release(one); }, 0); }
      },
        one.alert ? icon("alert") : null, h("p", null, one.words),
        one.back ? h("button", { type: "button", onclick: undo }, icon("undo"), "Undo", kbd("Z")) : null,
        one.alert ? h("button", { type: "button", class: "dismiss", "aria-label": "Dismiss", onclick: function () { dismiss(one); } }, icon("cross")) : null);
    }));
    placeMessages();
  }

  /* On Decide a narrow window docks the decision at its bottom, and a message takes the place of its heading. Where only
     the two choices or the way to Start are docked, it stands right above them. A wide window shows it under the decision,
     whose column then ends above it. */
  function placeMessages() {
    var dock = [".decision", ".choices", ".items-foot"].map(function (one) { return document.querySelector("[data-step='decide'] " + one); })
      .find(function (el) { return el && el.getClientRects().length && /sticky|fixed/.test(getComputedStyle(el).position); });
    var head = dock && dock.matches(".decision") && dock.querySelector(".choices");
    var box = dock && dock.getBoundingClientRect();
    var on = head ? head.getBoundingClientRect() : box;
    toasts.classList.toggle("heads", Boolean(head));
    toasts.style.bottom = on ? "calc(" + (window.innerHeight - on.top) + "px + var(--off))" : "";
    toasts.style.left = on ? on.left + "px" : "";
    toasts.style.right = on ? document.documentElement.clientWidth - on.right + "px" : "";
    document.documentElement.style.setProperty("--dock", box ? box.height + "px" : "0px");
    document.documentElement.style.setProperty("--said", messages.length ? toasts.offsetHeight + 24 + "px" : "0px");
  }

  function copyText(text, said, failed) {
    var copied = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error("none"));
    return copied.then(function () { say(said); }, function () { say(failed || NO_CLIPBOARD, { alert: true }); });
  }

  function copyNotes() {
    var waits = state.notes.waiting;
    closeMenu();
    copyText(state.notes.text, "Copied " + count(waits, "note") + ". Paste " + (waits === 1 ? "it" : "them") + " into the Claude session in this copy.",
      "The clipboard is not available here. Run /forge:board in the Claude session instead.");
  }

  function copyCommand(text) {
    closeMenu();
    copyText(text, ["Copied ", h("b", null, text), ". Run it in the Claude session in this copy."]);
  }

  /* ---- Moving about ---- */

  function placeOf(step) { return STEPS.findIndex(function (one) { return one[0] === step; }); }

  function go(step, options) {
    options = options || {};
    ui.way = placeOf(step) < placeOf(ui.step) ? "back" : "on";
    leaveCard();
    ui.step = step;
    ui.sheet = null;
    ui.pane = false;
    if (step === "decide") {
      var kept = ui.item && item(ui.item);
      ui.item = options.item || (kept && !kept.choice ? kept.id : firstItem());
      ui.pane = phone() && Boolean(options.item || undecided().length);
      showInList(ui.item);
    }
    history.pushState({ step: step, item: ui.item, pane: ui.pane }, "", PATHS[step]);
    render();
    window.scrollTo(0, 0);
    focusHeading();
    arrived();
  }

  function focusHeading() {
    focusOn(document.querySelector(ui.step === "decide" && (ui.pane || !phone()) ? "#pane h2" : "main h1"));
  }
  function focusOn(el) { if (el) el.focus({ preventScroll: true }); }

  function leaveCard() {
    ui.menu = null;
    ui.finished = false;
    ui.stay = null;
    ui.linger = null;
    ui.flow = {};
    ui.fresh = {};
  }

  /* What a move leaves behind is saved, and what it opens is read. */
  function arrived() {
    flush(false);
    markSeen();
    loadDiffs();
  }

  function openItem(id, focus, way) {
    var inside = ui.pane;
    var order = rows();
    var onRow = document.activeElement && document.activeElement.classList.contains("row");
    ui.way = way || (order.indexOf(id) < order.indexOf(ui.item) ? "back" : "on");
    leaveCard();
    ui.item = id;
    ui.pane = phone();
    showInList(id);
    /* On a phone the card covers the list. "list" says that the list is the step right before it. */
    var place = { step: "decide", item: id, pane: ui.pane, list: ui.pane && (!inside || Boolean(history.state && history.state.list)) };
    if (ui.pane && !inside) history.pushState(place, "", PATHS.decide);
    else history.replaceState(place, "", PATHS.decide);
    render();
    paneTop();
    var row = byId("row-" + id);
    if (row) row.scrollIntoView({ block: "nearest" });
    if (onRow && row) focusOn(row);
    else if (phone() || focus) focusOn(document.querySelector("#pane h2"));
    arrived();
  }

  function paneTop() {
    var pane = byId("pane");
    if (pane) pane.scrollTop = 0;
    if (phone()) window.scrollTo(0, 0);
  }

  function showInList(id) {
    var one = id && item(id);
    if (!one) return;
    if (ui.tab !== "all" && one.choice !== ui.tab) ui.tab = "all";
    if (one.group === "clean" && ui.tab === "all") ui.clean = true;
  }

  function closePane() {
    var id = ui.item;
    if (history.state && history.state.list) {
      history.back();
      return;
    }
    leaveCard();
    ui.way = "back";
    ui.pane = false;
    history.replaceState({ step: "decide", item: id }, "", PATHS.decide);
    render();
    window.scrollTo(0, 0);
    focusRow(id);
    flush(false);
  }

  function focusRow(id) {
    var row = id && byId("row-" + id);
    if (row) row.focus();
    else focusHeading();
  }

  window.addEventListener("popstate", function (event) {
    if (!state) return;
    /* An address with a new key is read right after this, so it has to stay in the bar until then. */
    if (KEY_IN_HASH.test(location.hash)) return;
    var place = event.state || { step: stepFromPath() };
    var left = ui.pane ? ui.item : null;
    var sheetLeft = ui.sheet;
    if (sheetLeft) {
      ui.sheet = null;
      ui.fresh = {};
    }
    if (open() || state.phase === "handed") {
      var step = place.step in PATHS && place.step !== "run" && place.step !== "done" ? place.step : "coming";
      ui.way = placeOf(step) < placeOf(ui.step) ? "back" : "on";
      leaveCard();
      ui.step = step;
      if (place.item && item(place.item)) ui.item = place.item;
      ui.pane = Boolean(place.pane && item(place.item)) && phone();
      if (ui.step === "decide" && !ui.item && !phone()) ui.item = firstItem();
    } else {
      history.replaceState({ step: ui.step }, "", PATHS[ui.step]);
    }
    ui.menu = null;
    render();
    if (left && !ui.pane && ui.step === "decide") focusRow(left);
    if (sheetLeft) focusOn(sheetHome && byId(sheetHome));
    arrived();
  });

  function stepFromPath() {
    for (var step in PATHS) if (PATHS[step] === location.pathname) return step;
    return "coming";
  }

  var seen = {};

  /* Replies count as read once their card is open in front of someone; they keep the New mark until the card is left. */
  function markSeen() {
    if (!state || document.hidden) return;
    var shown = [];
    if (ui.step === "decide" && ui.item && !ui.finished && (!phone() || ui.pane)) shown = [ui.item];
    else if (ui.sheet === "notes") shown = state.items.map(function (one) { return one.id; });
    else if (ui.sheet && findBundle(ui.sheet)) shown = findBundle(ui.sheet).items;
    var ids = [];
    shown.map(item).filter(Boolean).forEach(function (one) {
      unseen(one).forEach(function (note) {
        ui.fresh[note.id] = true;
        if (!seen[note.id]) ids.push(note.id);
      });
    });
    if (!ids.length) return;
    ids.forEach(function (id) { seen[id] = true; });
    write("/api/seen", { ids: ids }, true).then(function (saved) {
      if (!saved) ids.forEach(function (id) { delete seen[id]; });
    });
  }

  /* ---- Choices ---- */

  var sending = {};

  function decide(id, choice) {
    var one = item(id);
    if (!one || one.choice === choice || sending[id] || cannot(one, choice)) return;
    if (!open()) {
      say(LOCKED);
      return;
    }
    var before = state;
    var first = one.group === "decide" && !one.choice;
    if (ui.tab !== "all" && ui.item === id) ui.linger = id;
    sending[id] = true;
    write("/api/decide", { id: id, choice: choice }).then(function (saved) {
      delete sending[id];
      if (!saved) return;
      say(told(before, id, choice), { back: function () { return undoChoice(before, id); }, typing: choice === "decline" });
      if (ui.step !== "decide" || ui.item !== id) return;
      if (choice === "decline") {
        if (first) ui.flow[id] = true;
        render();
        focusReason(id);
        return;
      }
      delete ui.flow[id];
      if (first && writing(id)) {
        ui.stay = id;
        render();
      } else if (first) {
        onward(id);
      }
    });
  }

  /* A required item is always taken, and so is what a required item needs. */
  function cannot(one, choice) { return one.required || (choice === "decline" && Boolean(leadOf(one))); }
  function leadOf(one) {
    return one.blocks.map(function (other) { return item(other.id); }).find(function (it) { return it && it.required; }) || null;
  }

  function focusReason(id) {
    var field = byId("reason-" + id);
    var active = document.activeElement;
    if (!field || (active && active !== field && active.tagName === "TEXTAREA")) return;
    focusOn(field);
    /* Where the decision is not docked as a whole, the field can stand below the window. */
    if (getComputedStyle(field.closest(".decision")).position !== "sticky" || !field.closest(".decision").getClientRects().length) field.parentNode.scrollIntoView({ block: "nearest" });
    /* A reason kept from last time is selected, so Enter keeps it and typing replaces it. */
    field.setSelectionRange(ui.flow[id] ? 0 : field.value.length, field.value.length);
  }

  /* Text on this item that is not saved yet keeps the page where it is. */
  function writing(id) {
    return Boolean((ui.notes[id] || "").trim()) || Object.keys(ui.edits).some(function (noteId) {
      return ui.edits[noteId].item === id && ui.edits[noteId].text.trim() !== ui.edits[noteId].was;
    });
  }

  function nextWaiting(from) {
    var order = state.items.map(function (one) { return one.id; });
    var left = undecided().filter(function (one) { return one.id !== from; });
    return left.find(function (one) { return order.indexOf(one.id) > order.indexOf(from); }) || left[0] || null;
  }

  function onward(from) {
    var next = nextWaiting(from);
    var sheet = liftSheet();
    if (next) {
      openItem(next.id, true, "on");
    } else {
      finish();
    }
    landSheet(sheet, from);
  }

  function finish() {
    leaveCard();
    ui.way = "on";
    ui.finished = true;
    ui.item = null;
    ui.pane = phone();
    render();
    paneTop();
    focusOn(byId("to-start"));
    arrived();
  }

  function told(before, id, choice) {
    var moved = [];
    var back = { waits: [], taken: [], declined: [] };
    state.items.forEach(function (one) {
      var was = before.items.find(function (old) { return old.id === one.id; });
      if (!was || one.id === id || was.choice === one.choice) return;
      if (one.auto && one.auto.id === id) moved.push(nameOf(one));
      else if (!one.choice) back.waits.push(nameOf(one));
      else back[one.choice === "take" ? "taken" : "declined"].push(nameOf(one));
    });
    var words = [choice === "take" ? "Took " : "Declined ", h("b", null, nameOf(item(id)))];
    if (moved.length) words.push(", and with it " + list(moved) + ", which " + (choice === "take" ? "it needs" : moved.length === 1 ? "needs it" : "need it"));
    words.push(".");
    function again(names, one, many) { if (names.length) words.push(" " + list(names) + (names.length === 1 ? one : many) + " again."); }
    again(back.waits, " waits for your decision", " wait for your decision");
    again(back.taken, " is taken", " are taken");
    again(back.declined, " is declined", " are declined");
    return words;
  }

  /* Takes this one press back. The board keeps every other choice, so an item this press moved can stay for another's sake. */
  function undoChoice(before, id) {
    var moved = state.items.filter(function (one) {
      var was = before.items.find(function (old) { return old.id === one.id; });
      return was && one.id !== id && was.choice !== one.choice;
    }).map(function (one) { return { id: one.id, was: before.items.find(function (old) { return old.id === one.id; }).choice }; });
    return write("/api/undo", { id: id }).then(function (saved) {
      var one = item(id);
      if (!saved || !one) return saved;
      if (ui.step === "decide") openItem(id, true);
      else go("decide", { item: id });
      var words = [h("b", null, nameOf(one)), one.choice ? " is " + (one.choice === "take" ? "taken" : "declined") + " again." : " waits for your decision again."];
      moved.forEach(function (each) {
        var other = item(each.id);
        if (other && other.choice && other.choice !== each.was) {
          words.push(" " + nameOf(other) + " stays " + (other.choice === "take" ? "taken" : "declined") + (other.auto ? " with " + nameOf(other.auto) : "") + ".");
        }
      });
      say(words);
      return saved;
    });
  }

  function undo() {
    var message = messages.find(function (one) { return one.back; });
    if (!message || message.undoing) return;
    message.undoing = true;
    hold(message);
    message.back().then(function (saved) {
      message.undoing = false;
      if (saved === null) release(message);
      else dismiss(message);
    });
  }

  /* ---- Reasons and notes ---- */

  var saving = {};

  /* What is typed and on this page alone. "landed" is a note that can no longer reach Claude. */
  function drafts() {
    var found = [];
    function add(kind, id, about, text, drop, send) {
      if (text.trim() && (!state || item(about))) found.push({ kind: kind, key: kind + "-" + id, about: about, text: text.trim(), landed: kind === "note" && landed(about), drop: drop, send: send });
    }
    Object.keys(ui.edits).forEach(function (id) {
      var edit = ui.edits[id];
      if (edit.text.trim() !== edit.was) add("note", id, edit.item, edit.text, function () { delete ui.edits[id]; }, edit.kept && function () { saveEdit(id, true); });
    });
    Object.keys(ui.notes).forEach(function (id) { add("note", id, id, ui.notes[id], function () { delete ui.notes[id]; }, ui.kept[id] && function () { saveNote(id, true); }); });
    Object.keys(ui.reasons).forEach(function (id) {
      var one = state && item(id);
      if (!one || (!state.run && ui.reasons[id].trim() !== (one.reason || "").trim())) add("reason", id, id, ui.reasons[id], function () { delete ui.reasons[id]; });
    });
    return found;
  }

  function typing() { return drafts().some(function (one) { return !one.landed; }); }

  function landed(id) {
    if (!state || !state.run) return false;
    return state.phase === "done" || state.run.bundles.some(function (bundle) { return bundle.stage === "merged" && bundle.items.indexOf(id) >= 0; });
  }

  /* The tab keeps what is typed, so a reload loses none of it. */
  function keepDrafts() {
    if (!state) return;
    try {
      if (drafts().length) sessionStorage.setItem(DRAFTS, JSON.stringify({ copy: state.copy, notes: ui.notes, edits: ui.edits, reasons: ui.reasons }));
      else sessionStorage.removeItem(DRAFTS);
    } catch (error) { /* without storage the page still holds them until it is reloaded */ }
  }

  var draftsOf = null;

  function readDrafts() {
    var found = null;
    try { found = JSON.parse(sessionStorage.getItem(DRAFTS)); } catch (error) { /* nothing to bring back */ }
    if (!found) return;
    draftsOf = found.copy;
    ui.notes = found.notes;
    ui.edits = found.edits;
    ui.reasons = found.reasons;
  }

  /* Drafts from before a reload wait for the developer to send them, since they can be half written. */
  function settleDrafts() {
    if (draftsOf !== null && draftsOf !== state.copy) {
      ui.notes = {};
      ui.edits = {};
      ui.reasons = {};
    }
    Object.keys(ui.edits).forEach(function (noteId) {
      var edit = ui.edits[noteId];
      edit.kept = true;
      if (stillWaits(edit, noteId)) return;
      ui.notes[edit.item] = [ui.notes[edit.item], edit.text].filter(Boolean).join("\n");
      delete ui.edits[noteId];
    });
    Object.keys(ui.notes).forEach(function (id) { ui.kept[id] = true; });
    var left = drafts()[0];
    if (left && !ui.item) {
      ui.item = left.about;
      ui.pane = phone();
    }
  }

  function saveReason(id) {
    var one = item(id);
    if (!one || !(id in ui.reasons)) return Promise.resolve(true);
    if (!open()) return Promise.resolve(false);
    var text = ui.reasons[id];
    if (text.trim() === (one.reason || "").trim()) {
      delete ui.reasons[id];
      return Promise.resolve(true);
    }
    if (saving["reason-" + id] === text) return Promise.resolve(false);
    saving["reason-" + id] = text;
    return write("/api/reason", { id: id, text: text.trim() }).then(function (saved) {
      delete saving["reason-" + id];
      if (saved && ui.reasons[id] === text) delete ui.reasons[id];
      render();
      return saved;
    });
  }

  function reasonDone(id) {
    var on = ui.flow[id];
    var was = (item(id).reason || "").trim();
    saveReason(id).then(function (saved) {
      if (!saved || ui.item !== id) return;
      delete ui.flow[id];
      if (on && !writing(id)) {
        onward(id);
        return;
      }
      if (on) ui.stay = id;
      render();
      focusOn(byId("choose-decline"));
      var now = (item(id).reason || "").trim();
      if (!on && now !== was) say(now ? "Reason saved." : "Reason removed.");
    });
  }

  /* A note that was kept back goes out only when it is asked for. */
  function saveNote(id, asked) {
    var text = (ui.notes[id] || "").trim();
    if (!text || saving[id] === text || landed(id) || (ui.kept[id] && !asked)) return;
    saving[id] = text;
    write("/api/note", { item: id, text: text }).then(function (saved) {
      delete saving[id];
      if (saved && (ui.notes[id] || "").trim() === text) {
        delete ui.notes[id];
        delete ui.kept[id];
      }
      render();
      if (saved) announce("Note added. It waits for Claude.");
    });
  }

  function editNote(id, note) {
    ui.edits[note.id] = { item: id, text: note.text, was: note.text };
    render();
    var field = byId("edit-" + note.id);
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  /* The second half of a double click would land on the next note, which stands there by then. */
  function removeNote(id, note, event) {
    if (event.detail > 1 || saving.removal) return;
    saving.removal = true;
    var rest = waiting(item(id)).map(function (one) { return one.id; });
    var at = rest.indexOf(note.id);
    write("/api/note/remove", { id: note.id }).then(function (gone) {
      delete saving.removal;
      if (!gone) return;
      say("Note deleted.", { back: function () {
        return write("/api/note", { item: id, text: note.text }).then(function (saved) {
          if (saved) say("The note is back.");
          return saved;
        });
      } });
      focusOn(byId("change-" + (rest[at + 1] || rest[at - 1])) || byId("notes-title"));
    });
  }

  /* Closes an editor without saving. Changed words can still be brought back. */
  function dropEdit(noteId) {
    var edit = ui.edits[noteId];
    var changed = edit.text.trim() !== edit.was;
    endEdit(noteId, true);
    if (changed) say("Your change to the note is dropped.", { back: function () {
      if (!stillWaits(edit, noteId)) {
        ui.notes[edit.item] = edit.text;
        ui.kept[edit.item] = true;
      } else {
        ui.edits[noteId] = edit;
      }
      render();
      focusOn(byId("edit-" + noteId) || byId("note-" + edit.item));
      return Promise.resolve(true);
    } });
  }

  function endEdit(noteId, refocus) {
    delete ui.edits[noteId];
    render();
    if (refocus) focusOn(byId("change-" + noteId) || byId("notes-title"));
  }

  function stillWaits(edit, noteId) {
    var one = item(edit.item);
    return Boolean(one) && waiting(one).some(function (note) { return note.id === noteId; });
  }

  /* Claude can read a note while it is being edited. The new text then goes out as a note of its own. */
  function saveEdit(noteId, asked) {
    var edit = ui.edits[noteId];
    if (!edit || (edit.kept && !asked)) return;
    var text = edit.text.trim();
    if (!text) {
      if (asked) say("Write the note first.");
      return;
    }
    if (text === edit.was) {
      endEdit(noteId, asked);
      return;
    }
    var read = !stillWaits(edit, noteId);
    if (saving[noteId] === text || (read && landed(edit.item))) return;
    saving[noteId] = text;
    write(read ? "/api/note" : "/api/note/edit", read ? { item: edit.item, text: text } : { id: noteId, text: text }).then(function (saved) {
      delete saving[noteId];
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
      if (!edit.refused && !holdsFocus("editor-" + noteId) && !stillWaits(edit, noteId)) saveEdit(noteId);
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

  /* ---- Motion: what stays glides to its new place, and nothing holds the hands up ---- */

  var EASE = "cubic-bezier(.2, .8, .2, 1)";

  function places() {
    var found = {};
    if (!calm()) document.querySelectorAll("[data-glide]").forEach(function (el) { found[el.dataset.glide] = { box: el.getBoundingClientRect(), group: el.dataset.group }; });
    return found;
  }

  function glide(before) {
    if (calm() || !Object.keys(before).length) return;
    document.querySelectorAll("[data-glide]").forEach(function (el) {
      var was = before[el.dataset.glide];
      if (!was) return;
      var now = el.getBoundingClientRect();
      var x = was.box.left - now.left;
      var y = was.box.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
      el.classList.add("gliding");
      el.classList.toggle("crossing", was.group !== el.dataset.group);
      el.animate([{ transform: "translate(" + x + "px, " + y + "px)" }, { transform: "none" }], { duration: Math.abs(x) > 60 ? 520 : 220, easing: EASE })
        .onfinish = function () { el.classList.remove("gliding", "crossing"); };
    });
  }

  /* Where an element stands once it has glided there. */
  function resting(el) {
    var box = el.getBoundingClientRect();
    var moved = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { left: box.left - moved.m41, top: box.top - moved.m42, width: box.width, height: box.height };
  }

  function rollNumbers() {
    Board.dom.takeRolled().forEach(function (one) {
      if (!calm()) one.el.animate([{ transform: "translateY(" + (one.up ? "55%" : "-55%") + ")", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 280, easing: EASE });
    });
  }

  /* A decided item leaves as a picture of its sheet, so the next one is live under the hands at once. */
  function liftSheet() {
    var article = byId("article");
    var pane = byId("pane");
    if (calm() || !article || !pane) return null;
    var box = article.getBoundingClientRect();
    var top = Math.max(pane.getBoundingClientRect().top, 0);
    var sheet = document.createElement("div");
    var picture = article.cloneNode(true);
    picture.removeAttribute("id");
    picture.querySelectorAll("[id]").forEach(function (el) { el.removeAttribute("id"); });
    picture.style.marginTop = box.top - top + "px";
    sheet.className = "flying";
    sheet.inert = true;
    sheet.setAttribute("aria-hidden", "true");
    sheet.style.left = box.left - 28 + "px";
    sheet.style.top = top + "px";
    sheet.style.width = box.width + 56 + "px";
    sheet.style.height = Math.min(pane.clientHeight, window.innerHeight - top) + "px";
    sheet.appendChild(picture);
    return sheet;
  }

  function landSheet(sheet, id) {
    if (!sheet) return;
    document.querySelectorAll(".flying").forEach(function (el) { el.remove(); });
    document.body.appendChild(sheet);
    var from = sheet.getBoundingClientRect();
    var row = byId("row-" + id);
    var frames = [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-60px)" }];
    if (row) {
      var to = resting(row.parentNode);
      var list = byId("rows").getBoundingClientRect();
      var scale = to.width / from.width;
      var y = Math.max(list.top, Math.min(to.top, list.bottom - to.height));
      frames = [
        { opacity: 1, transform: "none", clipPath: "inset(0 0 0 0 round 22px)" },
        { opacity: 1, offset: 0.8 },
        { opacity: 0, transform: "translate(" + (to.left - from.left) + "px, " + (y - from.top) + "px) scale(" + scale + ")", clipPath: "inset(0 0 " + Math.max(0, from.height - to.height / scale) + "px 0 round 30px)" }
      ];
    }
    sheet.animate(frames, { duration: row ? 320 : 160, easing: "cubic-bezier(.3, .7, .2, 1)", fill: "forwards" }).onfinish = function () { sheet.remove(); };
  }

  /* ---- Pieces ---- */

  function stepLink(step, className, content, options) {
    options = options || {};
    return h("a", {
      href: PATHS[step], class: className, id: options.id || null,
      onclick: function (event) {
        event.preventDefault();
        if (event.metaKey || event.ctrlKey || event.shiftKey) openTab(step, options.item);
        else go(step, { item: options.item });
      },
      onauxclick: function (event) {
        if (event.button !== 1) return;
        event.preventDefault();
        openTab(step, options.item);
      }
    }, content);
  }

  /* A new tab needs the key, which goes in the fragment that no server sees. */
  function openTab(step, id) {
    window.open(PATHS[step] + "#k=" + encodeURIComponent(key) + (id ? "&item=" + encodeURIComponent(id) : ""), "_blank", "noopener");
  }

  function command(text, wide) {
    return h("button", { type: "button", class: "command" + (wide ? " wide" : ""), "aria-label": "Copy " + text, onclick: function () { copyCommand(text); } },
      h("code", null, text), icon("copy"));
  }

  function iconButton(name, label, onclick, options) {
    options = options || {};
    return h("button", {
      type: "button", id: options.id || null, class: "icon-button" + (options.look ? " " + options.look : ""), disabled: options.disabled,
      "aria-label": label, title: label, onclick: onclick
    }, icon(name));
  }

  function pullLink(pr) {
    if (!pr || !pr.number) return null;
    var url = webAddress(pr.url);
    if (!url) return h("span", { class: "pr" }, "#" + pr.number);
    return h("a", { class: "pr", href: url, target: "_blank", rel: "noopener noreferrer", "aria-label": "Pull request #" + pr.number + ", opens in a new tab" }, "#" + pr.number, icon("out"));
  }

  function support(full) {
    var whole = state.support.level === "full";
    return h("p", { class: "support" }, icon(whole ? "shield" : "alert"), h("span", null, h("b", null, whole ? "Full support from Velta. " : "Velta support at the day rate. "),
      whole ? full : state.support.gaps.map(function (gap) { return nameOf(gap) + " builds on " + nameOf(gap.needs) + ". "; }).concat("Taking every declined item is the way back to full support.")));
  }

  function seal() { return h("span", { class: "seal", "aria-hidden": "true" }, icon("check")); }

  /* ---- The header: the journey from the version the copy has to the one it gets ---- */

  function header() {
    return h("header", { class: "top", key: "top" },
      h("div", { class: "brand" }, Board.dom.lockup(), h("span", { class: "brand-name" }, "Velta Forge"), h("span", { class: "sr" }, "Migration board")),
      state && !gate ? route() : h("span"),
      h("div", { class: "top-end" }, state && !gate && ui.step !== "coming" ? notesMenu() : null, iconButton("help", "How this board works", openHowto)));
  }

  function route() {
    var c = state.counts;
    var run = state.run;
    var at = placeOf(ui.step);
    var decided = c.to_decide ? (c.to_decide - c.undecided) / c.to_decide : 1;
    var fills = [1, at > 0 || c.undecided < c.to_decide || !open() ? 1 : 0, at > 1 || c.to_decide ? decided : 0, run ? 1 : 0, run && run.total ? run.merged / run.total : 0];
    var reached = run ? 4 : c.undecided ? 1 : 2;
    var arrives = state.phase !== "closed" && (c.taken || c.undecided);
    var ends = state.declined_only ? [state.version, state.next_version] : [state.from, state.to];
    return h("nav", { class: "route", "aria-label": "The migration, step by step" },
      h("span", { class: "port" }, ends[0]),
      h("ol", null, STEPS.map(function (one, n) {
        var current = n === at;
        var left = one[0] === "decide" && open() ? c.undecided : 0;
        var past = !current && !left && (n < at || n < reached);
        var linked = !current && n < 3 && (open() || state.phase === "handed");
        var inside = [
          h("span", { class: "node" }, past ? icon("check") : null),
          h("span", { class: "stop-label" }, one[1],
            left ? h("span", { class: "left" }, roll(left), " left") : null,
            one[0] === "run" && run && state.phase !== "done" ? h("span", { class: "of" }, roll(run.merged), "/" + run.total) : null,
            past ? h("span", { class: "sr" }, ", done") : null)
        ];
        return h("li", { key: one[0], class: "stop" + (current ? " current" : past ? " past" : "") + (left && !current ? " asks" : "") },
          h("span", { class: "leg" + (n === 3 && state.phase === "handed" ? " moving" : ""), vars: { "--fill": String(fills[n]) } }, h("i")),
          n === 4 && arrives ? h("span", { class: "leg tail", vars: { "--fill": state.phase === "done" ? "1" : "0" } }, h("i")) : null,
          linked ? stepLink(one[0], "stop-in", inside) : h("span", { class: "stop-in", "aria-current": current ? "step" : null }, inside));
      })),
      h("span", { class: "port to" + (state.phase === "done" ? " arrived" : "") }, arrives ? ends[1] : null));
  }

  function toggleMenu(name) {
    ui.menu = ui.menu === name ? null : name;
    render();
    if (!ui.menu) return;
    var menu = byId(name + "-menu");
    menu.scrollIntoView({ block: "nearest" });
    focusOn(menu.querySelector('[aria-checked="true"]') || menu.querySelector("button") || menu);
  }

  function closeMenu(refocus) {
    if (!ui.menu) return;
    var home = byId(ui.menu + "-button");
    ui.menu = null;
    render();
    if (refocus) focusOn(home);
  }

  function menuKeys(event) {
    var all = Array.from(event.currentTarget.querySelectorAll(".menu-item"));
    var at = all.indexOf(document.activeElement);
    var to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (event.key === "Tab") closeMenu(true);
    else if (to !== undefined && all.length) {
      event.preventDefault();
      all[(to + all.length) % all.length].focus();
    }
  }

  function menuItem(iconName, title, text, onclick, options) {
    options = options || {};
    return h("button", { type: "button", class: "menu-item", key: options.key, role: options.role || "menuitem", "aria-checked": options.checked, onclick: onclick },
      iconName ? icon(iconName) : h("i"), h("span", null, h("b", { class: options.mono ? "mono" : null }, title), text ? h("small", null, text) : null));
  }

  function notesMenu() {
    var waits = state.notes.waiting;
    var on = ui.menu === "notes";
    var answered = state.phase === "closed" ? [] : state.items.filter(function (one) { return answers(one).length; });
    var fresh = answered.some(function (one) { return unseen(one).length; });
    return h("div", { class: "menu-home", key: "notes" },
      h("button", {
        type: "button", class: "icon-button", id: "notes-button", title: "Notes for Claude", "aria-haspopup": "menu", "aria-expanded": on ? "true" : "false",
        "aria-label": "Notes for Claude, " + (waits ? number(waits) + " waiting" : "none waiting") + (fresh ? ", new answer" : ""), onclick: function () { toggleMenu("notes"); }
      }, icon("note"), waits ? h("span", { class: "badge" + (fresh ? " fresh" : "") }, roll(waits)) : fresh ? h("span", { class: "badge fresh dot" }) : null),
      on ? h("div", { class: "menu", id: "notes-menu", role: "menu", tabindex: "-1", "aria-label": "Notes for Claude", onkeydown: menuKeys },
        h("p", { class: "menu-title", key: "title" }, waits ? count(waits, "note waits", "notes wait") + " for Claude" : "No note waits for Claude"),
        waits ? [
          menuItem("copy", "Copy for Claude", "Paste it into the Claude session in this copy.", copyNotes, { key: "copy" }),
          menuItem("terminal", "/forge:board", "Or run this there. Claude answers on each card.", function () { copyCommand("/forge:board"); }, { key: "command", mono: true })
        ] : null,
        answered.length ? h("p", { class: "menu-title", key: "answers" }, "Claude answered on") : null,
        answered.map(function (one) { return menuItem("spark", nameOf(one), unseen(one).length ? "New answer" : null, function () { openAnswer(one.id); }, { key: "answer-" + one.id }); }),
        waits || answered.length ? null : h("p", { class: "menu-note", key: "none" }, "Leave one on any item: what to keep intact, or a question.")) : null);
  }

  function openAnswer(id) {
    var bundle = state.run && state.run.bundles.find(function (one) { return one.items.indexOf(id) >= 0; });
    ui.menu = null;
    if (ui.step === "done") openSheet("notes", "notes-button");
    else if (bundle) openSheet(bundle.id, "notes-button");
    else if (state.run) render();
    else if (ui.step === "decide") openItem(id, true);
    else go("decide", { item: id });
  }

  /* ---- What's coming ---- */

  /* Why an item waits for a decision: its icon, the words on the item and the words over several. */
  function whyAsked(one) {
    if (one.declined_last) return ["past", "Declined last time", "was declined last time", "were declined last time"];
    if (one.touches) return ["alert", "Touches " + met(one.touches), "touches code you changed", "touch code you changed"];
    if (one.unchecked) return ["blind", "Not checked against your code", "could not be checked against your changes", "could not be checked against your changes"];
    return ["alert", "Waits for your decision", "waits for you", "wait for you"];
  }

  function ownFiles(touched) { return touched.files.filter(function (file) { return file.nature === "own-file"; }); }
  function carried(touched) { return touched.files.reduce(function (sum, file) { return sum + (file.nature === "own-file" ? 0 : file.lines); }, 0); }
  /* A path breaks after a slash. Only a part wider than its column breaks inside. */
  function parts(path, last) {
    return path.match(/[^/]*\/|[^/]+/g).map(function (part, n, all) { return h(last && n === all.length - 1 ? last : "span", null, part); });
  }

  function baseName(path) { return path.slice(path.lastIndexOf("/") + 1); }

  /* The developer's work a change meets: lines it carries across, and files of their own that Velta's take the place of. */
  function met(touched) {
    var lines = carried(touched);
    var own = ownFiles(touched).length;
    return [lines ? count(lines, "line") + " you changed" : null, own ? (own === 1 ? "a file" : own + " files") + " of your own" : null].filter(Boolean).join(" and ");
  }

  function comingView() {
    var only = state.declined_only;
    return h("div", { class: "view coming", key: "coming" },
      h("section", { class: "hero" },
        h("div", null,
          h("p", { class: "where" }, icon("branch"), h("span", null, state.copy)),
          h("h1", { tabindex: "-1" }, only ? "Take back what you declined" : ["Bring Release ", h("span", { class: "nowrap" }, state.to), " into your copy"]),
          h("p", { class: "lead" }, state.company + " owns Release " + state.to + ". ", only
            ? ["Your copy is at ", h("b", null, state.version), ". It declined " + (state.items.length === 1 ? "this item before. Take it back, or leave it declined." : "these items before. Take one back, or leave them declined.")]
            : ["This takes your copy from ", h("b", null, state.version), " to ", h("b", null, state.next_version), ". Nothing changes before you start."])),
        askCard()),
      notesBand(),
      only ? declinedMap() : releaseMap());
  }

  function askCard() {
    var c = state.counts;
    var asks = asked();
    var reasons = new Map();
    undecided().map(whyAsked).forEach(function (why) { reasons.set(why[3], { icon: why[0], words: why, n: (reasons.get(why[3]) || { n: 0 }).n + 1 }); });
    var next = c.undecided ? "Decide on " + count(c.undecided, "item") : asks.length ? "Review your choices" : "Continue to Start";
    return h("section", { class: "ask", "aria-labelledby": "ask-title" },
      h("h2", { id: "ask-title" }, c.undecided
        ? [h("span", { class: "big" }, roll(c.undecided)), " ", h("span", null, c.undecided === 1 ? "item needs your decision" : "items need your decision")]
        : [h("span", { class: "big" }, icon("check")), h("span", null, !asks.length ? "Nothing needs your decision" : asks.length === 1 ? "You decided on the one item" : "You decided on all " + asks.length + " items")]),
      h("ul", null,
        Array.from(reasons.values()).map(function (one) { return h("li", { class: "warm", key: one.words[3] }, icon(one.icon), h("span", null, h("b", null, number(one.n)), " " + one.words[one.n === 1 ? 2 : 3])); }),
        c.clean ? h("li", { key: "clean" }, icon("check"), h("span", null, h("b", null, number(c.clean)), c.clean === 1 ? " applies cleanly and starts taken" : " apply cleanly and start taken")) : null,
        state.declined_only && state.support.level !== "full" ? h("li", { key: "support" }, icon("shield"), h("span", null, "Taking every declined item brings back full support from Velta")) : null),
      stepLink(asks.length ? "decide" : "start", "button primary large", [h("span", null, next), icon("right")]));
  }

  function notesBand() {
    var waits = state.notes.waiting;
    var noted = state.items.filter(function (one) { return one.notes.length; });
    return h("section", { class: "band", "aria-labelledby": "band-title" },
      h("div", { class: "band-words" }, h("h2", { id: "band-title" }, icon("note"), "Notes for Claude"),
        h("p", null, "Leave a note on any item: what to keep intact, or a question. Claude answers on the item's card.")),
      h("div", { class: "band-ways" },
        h("div", null, command("/forge:board"), h("p", { class: "quiet" }, "Run this in your Claude session")),
        h("div", null, h("button", { type: "button", class: "button outline", disabled: !waits, onclick: copyNotes }, icon("copy"), h("span", null, "Copy " + (waits ? count(waits, "note") + " " : "") + "for Claude")),
          h("p", { class: "quiet" }, waits ? "Or paste " + (waits === 1 ? "it" : "them") + " into that session" : "Once a note waits"))),
      noted.length ? h("ul", { class: "noted" }, noted.map(function (one) {
        var answered = answers(one).length;
        var says = unseen(one).length ? "New answer from Claude" : waiting(one).length ? "Waits for Claude" : answered ? "Claude answered" : "Read by Claude";
        return h("li", { key: one.id }, stepLink("decide", "noted-item", [icon(answered ? "spark" : "note"), h("span", null, h("b", null, nameOf(one)), h("small", null, says))], { item: one.id }));
      })) : null);
  }

  function releaseMap() {
    var c = state.counts;
    var releases = [];
    state.items.forEach(function (one) { if (releases.indexOf(one.release) < 0) releases.push(one.release); });
    if (releases.indexOf(state.to) < 0) releases.push(state.to);
    releases.sort(function (a, b) { return String(a).localeCompare(String(b), "en", { numeric: true }); });
    var kinds = Object.keys(KIND_WORDS).filter(function (kind) { return c[kind]; });
    return h("section", { class: "sheet-card map", "aria-labelledby": "map-title" },
      h("div", { class: "card-head" }, h("h2", { id: "map-title" }, count(c.items, "item") + " on the way"),
        h("ul", { class: "legend" }, kinds.map(function (kind) { return h("li", { key: kind }, icon(KIND_ICONS[kind]), count(c[kind], KIND_WORDS[kind], kind === "patch" ? "patches" : null)); }))),
      h("ol", { class: "stations" + (releases.length === 1 ? " single" : ""), vars: { "--releases": String(releases.length) } },
        h("li", { class: "station origin", key: "origin" }, h("div", { class: "station-head" }, h("h3", null, state.from), h("p", null, "Your copy today"))),
        releases.map(function (release, n) { return station(release, n === releases.length - 1); })));
  }

  function station(release, last) {
    function rank(one) { return one.required ? 0 : one.group === "decide" ? 1 : 2; }
    var its = state.items.filter(function (one) { return one.release === release; }).sort(function (a, b) { return rank(a) - rank(b); });
    var all = ui.more[release] || its.length <= 9;
    return h("li", { key: release, class: "station" + (last ? " last" : "") },
      h("div", { class: "station-head" }, h("h3", null, release), h("p", null, its.length ? count(its.length, "item") : "No items")),
      h("ul", null, (all ? its : its.slice(0, 8)).map(function (one) {
        var asks = one.group === "decide" && !one.choice;
        var says = asks ? whyAsked(one)[1] : one.required ? "Lands first, and the rest waits for it" : one.choice === "decline" ? "Declined" : (wordsOf(one) || [])[0];
        return h("li", { key: one.id }, stepLink("decide", "stop-item" + (asks ? " asks" : ""),
          [icon(KIND_ICONS[one.kind]), h("span", { class: "stop-name" }, h("span", { class: "sr" }, KINDS[one.kind] + ": "), nameOf(one)), says ? h("span", { class: "stop-why", title: says }, says) : null], { item: one.id }));
      })),
      all ? null : h("button", { type: "button", class: "text-button", onclick: function () { ui.more[release] = true; render(); } }, "Show " + (its.length - 8) + " more", icon("down")));
  }

  function declinedMap() {
    return h("section", { class: "sheet-card map", "aria-labelledby": "map-title" }, h("div", { class: "card-head" }, h("h2", { id: "map-title" }, "Declined earlier")),
      h("ul", { class: "earlier" }, state.items.map(function (one) {
        var last = one.declined_last || { since: [] };
        return h("li", { key: one.id }, stepLink("decide", "earlier-item", [
          h("div", null, h("h3", null, nameOf(one)), h("p", { class: "quiet" }, one.component + ", " + one.version)),
          h("div", null, h("p", { class: "label" }, day(last.date) ? "Your reason on " + day(last.date) : "Your reason"), h("p", { class: "pre" }, last.reason || "No reason given.")),
          h("div", null, h("p", { class: "label" }, "What changed since"), h("p", { class: "wrap" }, last.since.length ? last.since.map(sentence).join(" ") : "Nothing.")),
          icon("next")
        ], { item: one.id }));
      })));
  }

  /* ---- Decide: the list ---- */

  /* An item that no longer belongs in the open tab stays there until another one is opened, so J and K go on from it. */
  function groups() {
    var asks = asked();
    var required = state.items.filter(function (one) { return one.required; });
    var clean = state.items.filter(function (one) { return one.group === "clean"; });
    function chose(choice) { return function (one) { return one.choice === choice || (choice === ui.tab && one.id === ui.linger); }; }
    var found = {
      all: [
        ["waits", "Needs your decision", asks.filter(chose(null))],
        ["decided", "Decided", asks.filter(function (one) { return one.choice; })],
        ["required", "Required, lands first", required],
        ["clean", clean.every(chose("take")) ? "Applies cleanly, taken" : "Applies cleanly", clean]
      ],
      take: [["decided", "You took", asks.filter(chose("take"))], ["required", "Required, lands first", required], ["applies", "Applies cleanly", clean.filter(chose("take"))]],
      decline: [["decided", "You declined", state.items.filter(chose("decline"))]]
    }[ui.tab];
    return found.filter(function (group) { return group[2].length; });
  }

  /* The items the list shows, in the order J and K go through them. */
  function rows() {
    var found = [];
    groups().forEach(function (group) { if (group[0] !== "clean" || ui.clean) group[2].forEach(function (one) { found.push(one.id); }); });
    return found;
  }

  /* How much of the developer's own work an item meets, and of what kind. */
  function meets(one) {
    var lines = carried(one.touches);
    var kinds = [];
    one.touches.files.forEach(function (file) { if (kinds.indexOf(NATURES[file.nature]) < 0) kinds.push(NATURES[file.nature]); });
    var said = (lines ? [count(lines, "line")] : []).concat(kinds.length > 2 ? [kinds[0], kinds.length - 1 + " more kinds"] : kinds);
    return said.map(function (each, n) { return n ? each.toLowerCase() : each; }).join(", ");
  }

  function under(one) {
    if (one.required) return "Structural change";
    if (one.group === "decide" && !one.choice) return one.touches && !one.declined_last ? meets(one) : whyAsked(one)[1];
    if (one.auto) return (one.choice === "decline" ? "Declined with " : "Taken with ") + nameOf(one.auto);
    /* While its reason can still be typed next to it, a decline has none yet. */
    if (one.choice === "decline") return ui.reasons[one.id] || one.reason || (ui.item === one.id && open() ? "Declined" : "No reason given");
    return one.component + ", " + one.version;
  }

  function row(one, group) {
    var asks = one.group === "decide" && !one.choice;
    var fresh = unseen(one).length;
    var notes = waiting(one).length;
    return h("li", { key: one.id, "data-glide": "row-" + one.id, "data-group": group }, h("button", {
      type: "button", id: "row-" + one.id, class: "row" + (asks ? " waits" : ""), "aria-current": ui.item === one.id ? "true" : null,
      onclick: function () { openItem(one.id); }
    },
      h("span", { class: "mark" }, asks ? h("i") : icon(one.required ? "lock" : one.choice === "decline" ? "cross" : "check")),
      h("span", { class: "row-name", title: nameOf(one) }, nameOf(one)),
      h("span", { class: "row-under" }, h("span", { class: "sr" }, asks ? "Waits for your decision. " : one.choice === "decline" ? "Declined. " : "Taken. "), under(one)),
      fresh || notes ? h("span", { class: "row-notes" + (fresh ? " fresh" : "") }, icon(fresh ? "spark" : "note"),
        h("span", { class: "sr" }, fresh ? "Claude answered" : count(notes, "note waits", "notes wait") + " for Claude")) : null));
  }

  function listView() {
    var c = state.counts;
    var amounts = { all: c.items, take: c.taken, decline: c.declined };
    var found = groups();
    return h("section", { class: "items", key: "list", "aria-label": "Items" },
      phone() ? h("h1", { class: "sr", tabindex: "-1" }, "Decide") : null,
      h("div", { class: "tabs at-" + ui.tab, role: "tablist", "aria-label": "Which items to show", onkeydown: tabKeys }, h("i", { class: "thumb" }), TABS.map(function (one) {
        var on = one[0] === ui.tab;
        return h("button", {
          type: "button", role: "tab", key: one[0], id: "tab-" + one[0], "aria-selected": on ? "true" : "false", "aria-controls": "rows", tabindex: on ? "0" : "-1",
          onclick: function () { pickTab(one[0]); }
        }, one[1], " ", roll(amounts[one[0]], "tab-count"));
      })),
      h("div", { class: "rows scroll", id: "rows", role: "tabpanel", "aria-labelledby": "tab-" + ui.tab }, found.length ? found.map(listGroup)
        : h("p", { class: "none", key: "none" }, ui.tab === "decline" ? "Nothing is declined." : "Nothing is taken yet.")),
      h("div", { class: "items-foot" }, c.undecided ? h("p", null, roll(c.undecided), c.undecided === 1 ? " item waits for your decision" : " items wait for your decision")
        : !phone() && !ui.item ? h("p", null, "Every item is decided") : stepLink("start", "button primary", [h("span", null, "Continue to Start"), icon("right")])));
  }

  function listGroup(group) {
    var folds = group[0] === "clean";
    var shut = folds && !ui.clean;
    var fresh = shut && group[2].some(function (one) { return unseen(one).length; });
    var held = group[2].filter(function (one) { return one.id !== ui.linger; }).length;
    var head = [h("span", null, group[1]), held ? roll(held) : null];
    return h("section", { key: group[0], class: "group" + (group[0] === "waits" ? " waiting" : "") },
      folds ? h("button", { type: "button", class: "group-head", "data-glide": "head-" + group[0], "aria-expanded": shut ? "false" : "true", onclick: function () { ui.clean = shut; render(); } },
        head, fresh ? h("span", { class: "row-notes fresh" }, icon("spark"), h("span", { class: "sr" }, "New answer from Claude")) : null, icon("down"))
        : h("h2", { class: "group-head", "data-glide": "head-" + group[0] }, head),
      shut ? null : h("ul", null, group[2].map(function (one) { return row(one, group[0]); })));
  }

  function pickTab(name) {
    ui.linger = null;
    ui.tab = name;
    var shown = rows();
    if (!phone() && ui.item && shown.length && shown.indexOf(ui.item) < 0 && name !== "all") openItem(shown[0]);
    else render();
    byId("rows").scrollTop = 0;
  }

  function tabKeys(event) {
    var at = TABS.findIndex(function (one) { return one[0] === ui.tab; });
    var to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    pickTab(TABS[(to + TABS.length) % TABS.length][0]);
    byId("tab-" + ui.tab).focus();
  }

  /* ---- Decide: one item ---- */

  function decideView() {
    var one = ui.item && item(ui.item);
    var list = !phone() || !ui.pane;
    return h("div", { class: "view decide", key: "decide" },
      phone() ? null : h("h1", { class: "sr" }, "Decide"),
      list ? listView() : null,
      !phone() || ui.pane ? h("div", { class: "pane scroll", id: "pane", key: "pane" },
        ui.finished ? finishedView() : one ? [article(one), h("div", { class: "rail", key: "rail" }, decision(one), notesCard(one))] : nothingAskedView()) : null);
  }

  function nothingAskedView() {
    return h("div", { class: "arrive", key: "calm" }, seal(), h("h2", { tabindex: "-1" }, "Every item applies cleanly"),
      h("p", { class: "lead" }, (state.counts.declined ? "None of them waits for you." : "All of them are taken.") + " Open one in the list to read it, or to decline it."),
      h("div", { class: "actions" }, stepLink("start", "button primary large", [h("span", null, "Continue to Start"), icon("right")])));
  }

  function finishedView() {
    var asks = asked().length;
    var none = !state.counts.taken;
    function part(title, choice) {
      var its = state.items.filter(function (one) { return one.choice === choice && (one.group === "decide" || choice === "decline"); });
      return its.length ? h("section", { key: choice }, h("h3", null, title, h("span", null, number(its.length))), h("ul", null, its.map(function (one) {
        return h("li", { key: one.id }, h("button", { type: "button", onclick: function () { openItem(one.id, true); } },
          h("span", null, h("b", null, nameOf(one)), choice === "decline" ? h("small", null, one.auto ? "Declined with " + nameOf(one.auto) : one.reason || "No reason given") : null), icon("next")));
      }))) : null;
    }
    return h("div", { class: "arrive", key: "finished" }, seal(),
      h("h2", { tabindex: "-1" }, asks === 1 ? "The one item is decided" : "All " + asks + " items are decided"),
      h("p", { class: "lead" }, none ? "You declined every item, so there is nothing to start. The next step closes the board."
        : "See what the migration takes, and who merges. Nothing in your copy changes before you start."),
      h("div", { class: "actions" }, stepLink("start", "button primary large", [h("span", null, none ? "Continue" : "Continue to Start"), icon("right")], { id: "to-start" })),
      h("div", { class: "recap" }, part("You took", "take"), part("You declined", "decline")));
  }

  function article(one) {
    var asks = one.group === "decide" && !one.choice;
    return h("article", { id: "article", class: "article " + ui.way, key: "article-" + one.id },
      phone() ? h("button", { type: "button", class: "text-button back", onclick: closePane }, icon("left"), "All items") : null,
      h("header", null,
        h("p", { class: "kicker" }, h("span", null, icon(KIND_ICONS[one.kind] || "version"), KINDS[one.kind] || one.kind), h("span", null, one.component), h("span", null, one.range),
          one.release ? h("span", null, "Release " + one.release) : null),
        h("h2", { tabindex: "-1" }, nameOf(one)),
        brings(one)),
      one.required ? h("section", { class: "part" }, h("h3", null, icon("lock"), "Required, never declined alone"),
        h("p", null, "The rest of the upgrade is written against it, so it lands alone and first, and the rest waits for it."),
        one.script ? h("p", null, "It ships as ", h("code", { class: "path" }, parts(one.script)), ", which renames in your own files, so your edits move with it.") : null) : null,
      one.touches ? touches(one, asks) : null,
      one.unchecked ? h("section", { class: "part" }, h("h3", { class: asks ? "warm" : null }, icon("blind"), "Not checked against your changes"),
        h("p", { class: "wrap" }, sentence(one.unchecked)), h("p", { class: "quiet" }, "It may touch lines you changed, so it waits for your decision.")) : null,
      one.declined_last ? lastTime(one, asks) : null,
      one.required || one.touches || one.unchecked || one.declined_last ? null
        : h("section", { class: "part" }, h("p", { class: "fine" }, icon("check"), "Applies cleanly. It touches no line you changed.")),
      details(one));
  }

  function describe(step) {
    if (!step.described) return null;
    return step.bullets.length ? step.bullets : step.line ? [step.line] : [];
  }

  /* The newest version's own words, or those of a later patch where the version has none; null when nothing is described. */
  function wordsOf(one) {
    var from = one.steps.map(function (step) { return step.kind; }).lastIndexOf("version");
    var newest = from < 0 ? one.steps : one.steps.slice(from);
    var told = newest.map(describe).filter(Boolean);
    var some = told.filter(function (words) { return words.length; });
    var own = from >= 0 && describe(newest[0]);
    return own && own.length ? own : some.length ? some[some.length - 1] : told.length ? [] : null;
  }

  function brings(one) {
    var words = wordsOf(one);
    if (!words) return h("p", { class: "quiet brings-none" }, "Not described yet.");
    return words.length ? h("ul", { class: "brings" }, words.slice(0, 3).map(function (text) { return h("li", null, text); })) : null;
  }

  function lastTime(one, asks) {
    var last = one.declined_last;
    var on = day(last.date);
    return h("section", { class: "part" },
      h("h3", { class: asks ? "warm" : null }, icon("past"), "You declined " + (last.version || "it") + (on ? " on " + on : " last time")),
      last.reason ? h("blockquote", null, last.reason) : null,
      last.worth ? h("p", { class: "wrap" }, h("b", null, "Worth another look. "), sentence(last.why)) : null,
      last.since.length ? [h("p", { class: "quiet" }, "What changed since"), h("ul", { class: "bullets" }, last.since.map(function (text) { return h("li", { class: "wrap" }, text); }))]
        : last.worth ? null : h("p", null, "Unchanged since you declined it."));
  }

  /* ---- The developer's change beside Velta's ---- */

  function touches(one, asks) {
    var files = one.touches.files;
    var own = ownFiles(one.touches);
    var lines = carried(one.touches);
    var held = diffs.hash === state.diffs && diffs.items[one.id];
    var beside = ui.beside === null ? wideQuery.matches : ui.beside;
    var both = held && held.files && held.files.some(function (diff) { return diff && diff.base && !diff.cut; });
    return h("section", { class: "part touches" },
      h("div", { class: "touches-head" },
        h("h3", { class: asks ? "warm" : null }, icon("alert"), lines ? "Touches " + met(one.touches) + (files.length > 1 && !own.length ? ", in " + files.length + " files" : "")
          : own.length === 1 ? "Velta adds a file where yours already stands" : "Velta adds " + own.length + " files where yours already stand"),
        both && !phone() ? h("div", { class: "views", role: "group", "aria-label": "How to read the changes" }, [[false, "Together"], [true, "Side by side"]].map(function (each) {
          return h("button", { type: "button", "aria-pressed": beside === each[0] ? "true" : "false", onclick: function () { ui.beside = each[0]; render(); } }, each[1]);
        })) : null),
      h("p", { class: "quiet" }, (lines ? "The session carries your lines across. " : "")
        + (own.length ? "Taking it puts Velta's in place of " + (lines && own.length === 1 ? "your own " + baseName(own[0].path) : own.length === 1 ? "yours" : "your own files") + ". " : "") + "None of your code leaves the copy."),
      files.map(function (file, n) { return change(one, file, n, held, beside && !phone()); }));
  }

  function change(one, file, n, held, beside) {
    var id = one.id + "/" + n;
    var shut = id in ui.shut ? ui.shut[id] : n > 2;
    return h("article", { class: "change", key: file.path },
      h("h4", null, h("button", { type: "button", class: "change-head", "aria-expanded": shut ? "false" : "true", onclick: function () { ui.shut[id] = !shut; render(); } },
        icon("next"), h("span", { class: "path" }, parts(file.path, "b")),
        h("span", { class: "nature" }, icon(file.nature), NATURES[file.nature] || file.nature))),
      h("p", { class: "says" }, file.nature === "own-file" ? null : h("b", null, count(file.lines, "line") + " of yours. "), sentence(file.what)),
      shut ? null : comparison(one, file, n, held, id, beside));
  }

  function comparison(one, file, n, held, id, beside) {
    if (!file.diff) return h("p", { class: "diff-note" }, "The two could not be compared line by line.");
    if (held && held.failed) {
      return h("p", { class: "diff-note wrap" }, held.why ? sentence(held.why) : ["The comparison did not load. ", h("button", { type: "button", class: "link", onclick: retryDiffs }, "Try again")]);
    }
    if (!held || !held.files || !held.files[n]) return h("div", { class: "diff-loading", role: "status" }, h("span", { class: "sr" }, "Reading the comparison"), h("i"), h("i"), h("i"), h("i"));
    return Board.diff.view(held.files[n], {
      id: id, name: file.path, beside: beside, opened: ui.opened, show: function (part, on) { ui.opened[part] = on; render(); }
    });
  }

  /* ---- An item's details ---- */

  function details(one) {
    /* Without a comparison to read, the details are what there is to go by. */
    var compared = one.touches && one.touches.files.some(function (file) { return file.diff; });
    var on = one.id in ui.details ? ui.details[one.id] : !compared && !phone();
    return h("section", { class: "part more" },
      h("button", { type: "button", class: "more-head", "aria-expanded": on ? "true" : "false", onclick: function () { ui.details[one.id] = !on; render(); } },
        h("span", null, "Details"), h("span", { class: "quiet" }, sizeText(one.size) ? sizeText(one.size) + " changed" : null), icon("down")),
      on ? detailsBody(one) : null);
  }

  function detailsBody(one) {
    var held = heldVersion(one);
    var files = one.files;
    var all = ui.allFiles[one.id] || files.length <= 12;
    var labels = one.steps.map(function (step) { return step.label; });
    var loose = one.learnings.filter(function (each) { return labels.indexOf(each.version) < 0; });
    function part(title, body) { return h("section", { key: title }, h("h4", null, title), body); }
    return h("div", { class: "more-body" },
      part("Versions", h("ol", { class: "versions" },
        held ? h("li", { class: "held", key: "held" }, h("b", null, held), h("span", { class: "quiet" }, "In your copy")) : null,
        one.steps.map(function (step) {
          var words = describe(step);
          return h("li", { key: step.label }, h("b", null, step.label), step.release ? h("span", { class: "quiet" }, "Release " + step.release) : null,
            !words ? h("p", { class: "quiet" }, "Not described yet.") : words.length > 1 ? h("ul", { class: "bullets" }, words.map(function (text) { return h("li", null, text); })) : words.length ? h("p", null, words[0]) : null,
            one.learnings.filter(function (each) { return each.version === step.label; }).map(function (each) { return h("p", { class: "quiet" }, "Learned: " + each.text); }));
        }))),
      loose.length ? part("Learned on the way", loose.map(function (each) { return h("p", null, each.text); })) : null,
      one.instructions ? part("How the session lands it", h("p", { class: "pre" }, one.instructions)) : null,
      one.validations.length ? part("Checked after it lands", h("ul", { class: "bullets" }, one.validations.map(function (text) { return h("li", null, text); }))) : null,
      files.length ? part("Files it touches", [
        h("ul", { class: "files" }, (all ? files : files.slice(0, 12)).map(function (path) { return h("li", null, h("code", { class: "path" }, parts(path))); })),
        all ? null : h("button", { type: "button", class: "text-button", onclick: function () { ui.allFiles[one.id] = true; render(); } }, "Show all " + number(files.length) + " files", icon("down"))
      ]) : null);
  }

  /* ---- The decision and its reason, one block ---- */

  function decision(one) {
    if (one.required) {
      return h("section", { class: "decision", key: "decision" }, h("h3", null, "Taken with the upgrade"),
        h("p", { class: "quiet" }, "To stay with what Release " + state.from + " brought in, close this board without starting."));
    }
    var asks = asked();
    var locked = !open();
    var declined = one.choice === "decline";
    var next = ui.stay === one.id && nextWaiting(one.id);
    return h("section", { class: "decision" + (one.choice ? " made" : ""), key: "decision", "aria-labelledby": "decision-title" },
      h("h3", { id: "decision-title" }, one.choice ? "Your decision" : "Take it or decline it?",
        one.group === "decide" && asks.length > 1 ? h("span", { class: "quiet" }, asks.indexOf(one) + 1 + " of " + asks.length) : null),
      h("div", { class: "choices", role: "group", "aria-label": "Take or decline " + nameOf(one) },
        choiceButton(one, "take", locked), choiceButton(one, "decline", locked || cannot(one, "decline"))),
      declined ? reasonField(one, locked) : null,
      ui.stay === one.id && !undecided().length ? stepLink("start", "button outline small stay", [h("span", null, "Continue to Start"), icon("right")]) : null,
      next ? h("button", { type: "button", class: "button outline small stay", onclick: function () { onward(one.id); } }, h("span", null, "Next: " + nameOf(next)), icon("right")) : null,
      locked ? h("p", { class: "ties quiet" }, icon("lock"), h("span", null, LOCKED)) : null,
      ties(one));
  }

  function choiceButton(one, choice, blocked) {
    var on = one.choice === choice;
    var take = choice === "take";
    var name = take ? (on ? "Taken" : "Take") : on ? "Declined" : "Decline";
    return h("button", {
      type: "button", class: "choice " + choice, id: "choose-" + choice, "aria-pressed": on ? "true" : "false", "aria-disabled": blocked ? "true" : null, "aria-keyshortcuts": take ? "T" : "D",
      /* The second half of a double click would land on the next item, which stands there by then. */
      onclick: function (event) { if (event.detail < 2) decide(one.id, choice); }
    },
      h("span", { class: "choice-mark" }, icon(take ? "check" : "cross")),
      h("span", { class: "choice-words" }, h("b", null, name), h("small", null, take ? takeSays(one) : declineSays(one))), kbd(take ? "T" : "D"));
  }

  function takeSays(one) {
    if (one.auto && one.choice === "decline") return "Takes " + nameOf(one.auto) + " too";
    if (one.touches) return landsOn(one.touches);
    return "Brings " + one.version + " into your copy";
  }

  /* What becomes of the developer's work once Velta's change lands. */
  function landsOn(touched) {
    var own = ownFiles(touched);
    var lines = carried(touched);
    if (!own.length) return "Your " + count(lines, "line is", "lines are") + " carried across";
    if (!lines) return own.length === 1 ? "Puts Velta's file in place of yours" : "Puts Velta's " + own.length + " files in place of yours";
    return "Carries " + count(lines, "line") + " across, and replaces your own " + (own.length === 1 ? baseName(own[0].path) : own.length + " files");
  }

  function declineSays(one) {
    var lead = leadOf(one);
    var falls = one.blocks.map(function (other) { return item(other.id); }).filter(function (it) {
      return it && (one.choice === "decline" ? it.auto && it.auto.id === one.id : it.choice !== "decline");
    }).map(nameOf);
    if (lead) return nameOf(lead) + " is required and needs it";
    if (falls.length) return "Also declines " + (falls.length > 2 ? falls.length + " items that need it" : list(falls));
    return heldVersion(one) ? "Your copy stays at " + heldVersion(one) : "Stays out of your copy";
  }

  /* What stands and falls with the item. */
  function ties(one) {
    var said = [];
    function named(where) { return one.needs.filter(function (need) { return need.where === where; }).map(nameOf); }
    var needs = named("board");
    var missing = named("missing");
    var also = state.items.filter(function (it) { return it.auto && it.auto.id === one.id && it.choice === one.choice; }).map(nameOf);
    if (one.auto) said.push(["link", one.choice === "decline" ? "Declined with " + nameOf(one.auto) + ", which it needs." : "Taken with " + nameOf(one.auto) + ", which needs it."]);
    else if (needs.length) said.push(["link", "Needs " + list(needs) + "."]);
    /* The Decline button itself names what falls with the item, unless there are too many to name. */
    if (also.length && (one.choice !== "decline" || also.length > 2)) said.push(["link", (one.choice === "decline" ? "Declining it also declined " : "Taking it also took ") + list(also) + "."]);
    else if (one.blocks.length && one.choice !== "decline") said.push(["link", "Needed by " + list(one.blocks.map(nameOf)) + "."]);
    if (missing.length) said.push(["alert", "Builds on " + list(missing) + ", which your copy does not hold."]);
    if (one.held_by.length) {
      said.push(["shield", list(one.held_by.map(nameOf)) + " in your copy " + (one.held_by.length === 1 ? "builds" : "build") + " on it. "
        + (one.kind === "new" ? "Without it, Velta supports your copy at the day rate." : "Declining it keeps the version your copy holds.")]);
    }
    return said.map(function (each) { return h("p", { class: "ties", key: each[1] }, icon(each[0]), h("span", { class: "wrap" }, each[1])); });
  }

  function reasonField(one, locked) {
    var id = "reason-" + one.id;
    return h("div", { class: "reason", key: id },
      h("label", { "for": id }, "Why you decline it"),
      h("textarea", {
        id: id, rows: "2", maxlength: "2000", placeholder: "Optional, for your record", readonly: locked, "aria-describedby": id + "-hint",
        value: one.id in ui.reasons ? ui.reasons[one.id] : one.reason || "",
        oninput: function (event) {
          ui.reasons[one.id] = event.target.value;
          keepDrafts();
          fit(event.target);
        },
        onblur: onLeave(id, function () { saveReason(one.id); }),
        onkeydown: function (event) { if (enters(event)) reasonDone(one.id); }
      }),
      h("div", { class: "reason-foot" }, h("p", { id: id + "-hint", class: "quiet" }, "Kept with the decline in ", h("code", null, ".forge/items.yml")),
        locked ? null : h("button", { type: "button", class: "button ink small", onclick: function () { reasonDone(one.id); } }, h("span", null, ui.flow[one.id] ? "Next" : "Save"), icon(ui.flow[one.id] ? "right" : "check"))));
  }

  /* Enter sends a short text; with Shift it breaks the line. */
  function enters(event) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return false;
    event.preventDefault();
    return true;
  }

  /* A field is as tall as its text, up to a height that leaves the rest of the card in view. */
  function fit(field) {
    field.style.height = "auto";
    field.style.height = Math.min(field.scrollHeight + 2, 200) + "px";
    field.forgeFit = field.value;
    placeMessages();
    if (field === document.activeElement && field.closest(".notes-card")) field.scrollIntoView({ block: "nearest" });
  }

  /* ---- Notes for Claude: a card of its own ---- */

  function notesCard(one) {
    return h("section", { class: "notes-card", key: "notes-" + one.id, "aria-labelledby": "notes-title" },
      h("h3", { id: "notes-title", tabindex: "-1" }, icon("note"), "Notes for Claude"),
      thread(one, false), composer(one),
      one.notes.length ? null : h("p", { class: "quiet" }, "Not part of your decision. Claude answers here."));
  }

  function thread(one, still) {
    var mine = one.notes.filter(function (note) { return note.who === "you"; });
    var ids = mine.map(function (note) { return note.id; });
    var shown = [];
    mine.forEach(function (note) {
      shown.push(!still && note.id in ui.edits ? editor(note) : noteView(one, note, still));
      one.notes.forEach(function (other) { if (other.who === "claude" && other.answers === note.id) shown.push(answerView(other)); });
    });
    one.notes.forEach(function (other) { if (other.who === "claude" && ids.indexOf(other.answers) < 0) shown.push(answerView(other)); });
    return shown.length ? h("ul", { class: "thread" }, shown) : null;
  }

  function answerView(note) {
    var fresh = ui.fresh[note.id] || !note.seen;
    return h("li", { key: note.id, class: "note answer" + (fresh ? " fresh" : "") },
      h("p", { class: "note-who" }, icon("spark"), "Claude", fresh ? h("span", { class: "new" }, "New") : null), h("p", { class: "pre" }, note.text));
  }

  function noteView(one, note, still) {
    var waits = note.status === "waiting";
    return h("li", { key: note.id, class: "note" }, h("p", { class: "pre" }, note.text),
      h("div", { class: "note-foot" }, h("span", { class: "quiet" }, waits ? "Waits for Claude" : "Read by Claude"),
        waits && !still ? [
          iconButton("pencil", "Edit the note", function () { editNote(one.id, note); }, { look: "small", id: "change-" + note.id }),
          iconButton("trash", "Delete the note", function (event) { removeNote(one.id, note, event); }, { look: "small" })
        ] : null));
  }

  function editor(note) {
    var id = "editor-" + note.id;
    return h("li", { id: id, key: id, class: "note editing", onfocusout: onLeave(id, function () { saveEdit(note.id); }) },
      h("textarea", {
        id: "edit-" + note.id, rows: "2", maxlength: "4000", "aria-label": "Your note", value: ui.edits[note.id].text,
        oninput: function (event) {
          ui.edits[note.id].text = event.target.value;
          ui.edits[note.id].kept = false;
          keepDrafts();
          fit(event.target);
        },
        onkeydown: function (event) {
          if (enters(event)) saveEdit(note.id, true);
          else if (event.key === "Escape" && !event.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            dropEdit(note.id);
          }
        }
      }),
      /* A press on a button leaves the focus in the field. Safari would drop it, and that saves the edit. */
      h("div", { class: "note-foot", onmousedown: function (event) { event.preventDefault(); } },
        h("span", { class: "quiet" }, note.status === "waiting" ? "Waits for Claude" : "Read by Claude. Your change goes out as a new note."),
        iconButton("cross", "Cancel", function () { dropEdit(note.id); }, { look: "small" }),
        iconButton("check", "Save the note", function () { saveEdit(note.id, true); }, { look: "small on" })));
  }

  function composer(one) {
    var field = "note-" + one.id;
    var typed = Boolean((ui.notes[one.id] || "").trim());
    var kept = typed && ui.kept[one.id];
    return [h("div", { class: "composer", key: field },
      h("textarea", {
        id: field, rows: "1", maxlength: "4000", placeholder: "What to keep intact, or a question", "aria-label": "A note for Claude on " + nameOf(one), value: ui.notes[one.id] || "",
        oninput: function (event) {
          ui.notes[one.id] = event.target.value;
          delete ui.kept[one.id];
          keepDrafts();
          fit(event.target);
          if (kept || typed !== Boolean(event.target.value.trim())) render();
        },
        onblur: onLeave(field, function () { saveNote(one.id); }),
        onkeydown: function (event) {
          if (enters(event)) saveNote(one.id, true);
          else if (event.key === "Escape" && typed) {
            ui.kept[one.id] = true;
            render();
          }
        }
      }),
      h("div", { onmousedown: function (event) { event.preventDefault(); } },
        iconButton("right", "Add the note", function () { saveNote(one.id, true); }, { look: "small on", disabled: !typed }))),
      kept ? h("p", { class: "quiet kept-back", key: field + "-kept" }, "Not added yet. Press Enter in the field to add it.") : null];
  }

  /* Notes from before a reload or an Escape. They can be half written, so they go out only once they are added. */
  function heldBack() { return drafts().filter(function (one) { return one.send && !one.landed; }); }

  function heldNotes(words) {
    var some = heldBack();
    return some.length ? h("section", { class: "unsent", key: "held-notes" }, h("h2", null, some.length === 1 ? "One note is not added yet" : number(some.length) + " notes are not added yet"),
      h("p", { class: "quiet" }, words), leftOver(some)) : null;
  }

  /* Typed text that has no field to stand in here: to add or to copy, or to drop. */
  function leftOver(some) {
    return some.map(function (one) {
      var about = state && item(one.about);
      return h("section", { class: "left-over", key: one.key },
        h("p", { class: "note-who" }, icon("note"), (one.kind === "note" ? "Your note" : "Your reason") + (about ? " on " + nameOf(about) : "")),
        h("p", { class: "pre" }, one.text),
        h("div", { class: "actions" },
          one.send && !one.landed && !gate ? h("button", { type: "button", class: "button outline small", onclick: one.send }, icon("check"), h("span", null, "Add"))
            : h("button", { type: "button", class: "button outline small", onclick: function () { copyText(one.text, "Copied."); } }, icon("copy"), h("span", null, "Copy")),
          state ? h("button", { type: "button", class: "button plain small", onclick: function () { one.drop(); render(); } }, h("span", null, "Discard")) : null));
    });
  }

  function tooLate(ids) {
    var some = drafts().filter(function (one) { return one.landed && ids.indexOf(one.about) >= 0; });
    return some.length ? h("section", { class: "unsent", key: "too-late" }, h("h3", null, "Not sent to Claude"),
      h("p", { class: "quiet" }, "What it is about is merged, so Claude no longer gets it."), leftOver(some)) : null;
  }

  /* ---- Start ---- */

  function startView() {
    if (state.phase === "closed") return closedView();
    if (state.counts.items && !state.counts.taken && !state.counts.undecided) return leaveView();
    var cost = state.cost;
    var handed = state.phase === "handed";
    return h("div", { class: "view start" + (handed ? " handed" : ""), key: "start" },
      h("section", { class: "launch" },
        h("div", { class: "launch-main" },
          h("h1", { tabindex: "-1" }, "Start your migration"),
          cost.items ? [
            h("p", { class: "about", key: "about" }, h("span", null, "About"), " ", roll(cost.minutes, "huge"), " ", h("span", null, cost.minutes === 1 ? "minute" : "minutes")),
            h("p", { class: "pace quiet", key: "pace" }, pace(cost)),
            sums(cost)
          ] : h("p", { class: "lead nothing", key: "nothing" }, "Nothing is taken yet. Once you take " + (state.counts.items === 1 ? "the" : "an") + " item, this shows the pull requests, files, CI runs and time it takes."),
          state.session && state.session.line && !handed ? h("div", { class: "held-line", role: "note", id: "held", tabindex: "-1", key: "held" }, icon("terminal"), h("p", { class: "wrap" }, h("b", null, "From your Claude session. "), state.session.line)) : null,
          handed ? handedNote() : [heldNotes("Start leaves " + (heldBack().length === 1 ? "it" : "them") + " out until you add " + (heldBack().length === 1 ? "it." : "them.")), launchRow()],
          support("Every item you take has what it builds on.")),
        settingsCard(handed)),
      cost.bundles.length ? planView(cost) : null);
  }

  function pace(cost) {
    return (cost.pull_requests > cost.at_once ? "At most " + cost.at_once + " pull requests at once, on " : "On ") + (state.settings.workflows ? "Velta's migration workflow" : "subagents, which build slower")
      + (cost.confirmations ? ", with about 10 minutes for " + (cost.confirmations === 1 ? "the merge you confirm" : "each of the " + cost.confirmations + " merges you confirm") : "") + ".";
  }

  function sums(cost) {
    var bits = [];
    if (cost.declined) bits.push(number(cost.declined) + " declined");
    if (cost.undecided) bits.push(number(cost.undecided) + " to decide");
    var edited = cost.lines ? count(cost.lines, "line") + (cost.unsized ? ", " + count(cost.unsized, "item") + " of unknown size left out" : "") : cost.unsized ? "of unknown size" : null;
    return h("dl", { class: "sums", key: "sums" }, [
      ["Items taken", cost.items, bits.length ? bits.join(", ") : "of " + number(state.counts.items)],
      ["Pull requests", cost.pull_requests, "one per bundle"],
      cost.files ? ["Files edited", cost.files, edited] : null,
      ["CI runs", cost.ci_runs, "two per pull request"]
    ].filter(Boolean).map(function (one) { return h("div", { key: one[0] }, h("dt", null, one[0]), h("dd", null, roll(one[1])), h("dd", { class: "quiet" }, one[2])); }));
  }

  function launchRow() {
    var left = state.counts.undecided;
    var notes = state.notes.waiting;
    var held = heldBack().length;
    return h("div", { class: "launch-go", key: "go" },
      left ? stepLink("decide", "button primary huge", [h("span", null, "Decide on " + count(left, "item")), icon("right")]) : null,
      h("button", { type: "button", class: "button huge " + (left ? "plain" : "primary"), id: "go", disabled: left > 0, "aria-describedby": "go-says", onclick: start }, icon("play"), h("span", null, "Start migration")),
      left ? h("p", { class: "quiet", id: "go-says" }, "The migration starts once every item is decided.")
        : h("p", { class: "quiet", id: "go-says" }, "Nothing in your copy changes before you start." + (notes ? " Start hands your " + (notes === 1 ? "note" : number(notes) + " notes") + " to Claude" + (held ? ", without the " + (held === 1 ? "one" : number(held)) + " not added yet." : ".") : "")));
  }

  function handedNote() {
    return h("div", { class: "handed-note", id: "handed", tabindex: "-1", key: "handed" }, h("span", { class: "pulse" }),
      h("div", null, h("h2", null, "Handed to your Claude session."), h("p", null, "Your choices are locked until the session takes it from here or hands the board back. Follow it there.")));
  }

  function settingsCard(handed) {
    var settings = state.settings;
    function set(name, value) {
      var body = {};
      body[name] = value;
      write("/api/settings", body);
    }
    function onOff(name, label, tag, says) {
      return h("label", { class: "option switch", key: name },
        h("input", { type: "checkbox", role: "switch", checked: Boolean(settings[name]), "aria-label": label, "aria-describedby": name + "-says", onchange: function (event) { set(name, event.target.checked); } }),
        h("span", null, h("b", null, label), tag ? h("em", null, tag) : null, h("small", { id: name + "-says" }, says)));
    }
    return h("div", { class: "how" },
      h("fieldset", { disabled: handed }, h("legend", null, "Who merges"), MERGE.map(function (one) {
        var on = settings.merge === one[0];
        return h("label", { class: "option" + (on ? " on" : ""), key: one[0] },
          h("input", { type: "radio", name: "merge", value: one[0], checked: on, onchange: function () { set("merge", one[0]); } }),
          h("span", null, h("b", null, one[1]), one[0] === "open" ? h("em", null, "Default") : null, h("small", null, one[2])));
      })),
      h("fieldset", { disabled: handed }, h("legend", null, "How it runs"),
        onOff("workflows", "Velta's migration workflow", "Recommended", settings.workflows ? "On the workflow definitions Velta ships." : "Off. It runs on subagents instead, which build slower."),
        onOff("reports", "Reports to Velta", null, settings.reports ? "Findings the session fixes can go to Velta, never your code. This version of the plugin cannot send them yet." : "Off. Findings the session fixes stay in your copy.")));
  }

  /* One hand-over at a time: a second click while the first is on its way does nothing.
     Start and Close lock the fields, so what is still typed in one is saved first. A note held back stays here, and both
     steps show it. */
  var handing = false;

  function handOver(path, then) {
    if (handing) return;
    handing = true;
    flush(true);
    write(path, {}).then(function (saved) {
      handing = false;
      if (saved) then();
    });
  }

  function start() {
    handOver("/api/start", function () {
      window.scrollTo(0, 0);
      focusOn(byId("handed"));
    });
  }

  /* ---- Start: the bundles as a line that splits in up to three and joins again ---- */

  /* The bundles the developer merges at the chosen level, or none where that does not add up to the server's own count. */
  function yoursToMerge(cost) {
    var level = state.settings.merge;
    var found = level === "always" ? [] : cost.bundles.filter(function (bundle) {
      return level === "person" || bundle.items.map(item).some(function (one) { return one.touches || one.unchecked; });
    });
    return found.length === cost.confirmations ? found : [];
  }

  function endOf(lane) { return lane.length ? lane[lane.length - 1].at + 1 : 0; }

  /* Lays the bundles out in the board's order, each after the last one it waits for, on that one's lane when it is free. */
  function lanesOf(bundles, atOnce) {
    var lanes = [];
    var where = {};
    for (var n = 0; n < Math.min(atOnce, bundles.length); n += 1) lanes.push([]);
    bundles.forEach(function (bundle) {
      var before = bundle.needs.map(function (id) { return where[id]; }).filter(Boolean);
      var from = before.reduce(function (most, one) { return Math.max(most, one.at + 1); }, 0);
      var behind = before.find(function (one) { return endOf(one.lane) === from && one.at + 1 === from; });
      var lane = behind ? behind.lane : lanes.slice().sort(function (a, b) { return endOf(a) - endOf(b); })[0];
      where[bundle.id] = { bundle: bundle, lane: lane, at: Math.max(from, endOf(lane)) };
      lane.push(where[bundle.id]);
    });
    return lanes.filter(function (lane) { return lane.length; });
  }

  function needsOf(bundle, bundles) { return bundle.needs.map(function (id) { return bundles.find(function (one) { return one.id === id; }); }).filter(Boolean); }

  function isFirst(bundle) { return bundle.items.map(item).some(function (one) { return one && one.required; }); }

  /* The bundles from the version the copy holds to the one it gets. Start draws what will happen, and Running how far it is. */
  function bundleMap(bundles, live, stop) {
    var trunk = bundles.filter(isFirst);
    /* A phone has one line, in the order the bundles land. */
    var lanes = lanesOf(bundles.filter(function (bundle) { return trunk.indexOf(bundle) < 0; }), phone() ? 1 : state.cost.at_once);
    var legs = lanes.reduce(function (most, lane) { return Math.max(most, endOf(lane)); }, 0);
    var again = state.declined_only;
    function past(some) { return some.every(function (one) { return one.column === "merged" || one.column === "dropped"; }) ? " past" : ""; }
    /* The line goes on in full only behind a stop that has merged, with every stop before it on its lane. */
    function leg(bundle, at, before) {
      return h("li", { class: "leg-stop" + (live ? " " + bundle.column + past(before.concat(bundle)) : ""), key: bundle.id, vars: { "--at": at } }, stop(bundle));
    }
    return h("div", { class: "plan-map scroll-x" + (live ? " live" : "") + (legs > (live ? 4 : 6) && !phone() ? " dense" : ""), vars: { "--legs": String(legs) }, tabindex: live ? null : "0", role: "region", "aria-label": "The bundles, in the order they land" },
      h("p", { class: "port" }, h("b", null, again ? state.version : state.from), h("span", null, again ? "today" : state.version)),
      trunk.length ? h("ol", { class: "trunk" }, trunk.map(function (bundle, n) { return leg(bundle, "auto", trunk.slice(0, n)); })) : null,
      lanes.length ? h("div", { class: "tracks" + (lanes.length > 1 ? " split" : "") }, lanes.map(function (lane, n) {
        return h("div", { class: "track-line", key: n }, h("i", { class: "fork" + past(trunk) }), h("ol", null,
          lane[0].at ? h("li", { class: "leg-wait" + past(trunk), key: "wait", "aria-hidden": "true", vars: { "--at": "1 / " + (lane[0].at + 1) } }) : null,
          lane.map(function (each, at) { return leg(each.bundle, each.at + 1 + " / " + (lane[at + 1] ? lane[at + 1].at + 1 : -1), trunk.concat(lane.slice(0, at).map(function (one) { return one.bundle; }))); })), h("i", { class: "join" + past(bundles) }));
      })) : null,
      h("p", { class: "port end" + past(bundles) }, h("b", null, again ? state.next_version : state.to), h("span", null, again ? "once it lands" : state.next_version)));
  }

  function planView(cost) {
    var yours = yoursToMerge(cost);
    var merged = cost.confirmations ? cost.pull_requests === 1 ? "You merge it." : "You merge " + number(cost.confirmations) + (cost.confirmations < cost.pull_requests ? ". The others merge themselves." : ".") : "Each merges itself.";
    return h("section", { class: "sheet-card plan", "aria-labelledby": "plan-title" },
      h("div", { class: "card-head" }, h("h2", { id: "plan-title" }, count(cost.pull_requests, "pull request") + (cost.pull_requests > cost.at_once ? ", at most " + cost.at_once + " at once" : "")), h("p", { class: "quiet" }, merged)),
      bundleMap(cost.bundles, false, function (bundle) {
        var before = needsOf(bundle, cost.bundles).filter(function (one) { return !isFirst(one); });
        return [h("b", null, bundle.title), h("span", null, bundleSize(bundle)),
          before.length ? h("span", null, "After " + list(before.map(function (one) { return one.title; }))) : null,
          yours.indexOf(bundle) >= 0 ? h("span", { class: "yours" }, icon("person"), "You merge it") : null];
      }));
  }

  function progressMap() {
    return h("section", { class: "progress", key: "progress", "aria-labelledby": "progress-title" }, h("h2", { id: "progress-title", class: phone() ? null : "sr" }, "The whole run"),
      bundleMap(state.run.bundles, true, function (bundle) {
        var id = "stop-" + bundle.id;
        return [h("button", { type: "button", id: id, "aria-haspopup": "dialog", "aria-expanded": ui.sheet === bundle.id ? "true" : "false", onclick: function () { openSheet(bundle.id, id); } },
          h("b", null, bundle.title), h("span", null, h("span", { class: "sr" }, ", "), bundle.stage === "waiting" ? "Needs you" : STAGES[bundle.stage] || bundle.stage))];
      }));
  }

  function bundleSize(bundle) {
    var its = bundle.items.map(item);
    var known = its.every(function (one) { return one.size && typeof one.size.lines === "number"; });
    return count(its.length, "item") + (known ? ", " + count(its.reduce(function (sum, one) { return sum + one.size.lines; }, 0), "line") : "");
  }

  function whyNot(reason, one) {
    return reason || (one && one.auto ? "Declined with " + nameOf(one.auto) + ", which it needs." : "No reason given.");
  }

  /* ---- Nothing taken: leaving the board and the board once closed ---- */

  function stays() { return "Your copy stays at " + whole(state.version) + ", with Release " + state.from + " brought in."; }

  function leaveView() {
    var one = state.items.length === 1;
    return h("div", { class: "view leaving", key: "leave" }, h("section", { class: "arrive" },
      h("h1", { tabindex: "-1" }, one ? "Leave it declined" : "Leave them declined"),
      h("p", { class: "lead wrap" }, "You declined " + (state.items.length > 4 ? "every item" : list(state.items.map(nameOf))) + ", so there is nothing to start. " + stays()),
      h("ul", { class: "left-out" }, state.items.map(function (each) {
        return h("li", { key: each.id }, icon("cross"), h("div", null, h("b", null, nameOf(each)), h("p", { class: "pre" }, whyNot(each.reason, each))));
      })),
      support("Your copy keeps it, since every item it holds has what it builds on."),
      heldNotes("Closing the board leaves out what you do not add."),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "button primary large", onclick: function () { handOver("/api/close", focusHeading); } }, h("span", null, "Close the board")),
        stepLink("decide", "button plain large", [icon("left"), h("span", null, "Back to Decide")])),
      h("p", { class: "quiet" }, one ? "Closing the board records the decline again in .forge/items.yml. It comes back on this board whenever you run /forge:bump."
        : "Closing the board records each decline again in .forge/items.yml. They come back on this board whenever you run /forge:bump.")));
  }

  function closedView() {
    var one = state.items.length === 1;
    var reasoned = state.items.every(function (each) { return each.reason; });
    return h("div", { class: "view leaving", key: "closed" }, h("section", { class: "arrive" }, seal(),
      h("h1", { tabindex: "-1" }, "The board is closed"),
      h("p", { class: "lead wrap" }, (state.items.length > 4 ? "Every item stays" : list(state.items.map(nameOf)) + (one ? " stays" : " stay")) + " declined, and the session records it in .forge/items.yml"
        + (reasoned ? (one ? " with your reason. " : " with your reasons. ") : ". ") + stays()),
      support("Your copy keeps it, since every item it holds has what it builds on."),
      h("p", { class: "quiet" }, "Run this to open the board again later. A declined item always comes back on it."),
      h("div", { class: "actions" }, command("/forge:bump"),
        h("button", { type: "button", class: "button plain", onclick: function () { handOver("/api/reopen", focusHeading); } }, icon("undo"), h("span", null, "Changed your mind? Open it again")))));
  }

  /* ---- Running ---- */

  function findBundle(id) { return state.run ? state.run.bundles.find(function (one) { return one.id === id; }) || null : null; }
  function bundleItems(bundle) { return bundle.items.map(item).filter(Boolean); }
  function inLane(column) { return state.run.bundles.filter(function (one) { return one.column === column; }); }

  function kindsOf(bundle) {
    var its = bundleItems(bundle);
    if (its.length === 1) return KINDS[its[0].kind] || "1 item";
    return Object.keys(KIND_WORDS).map(function (kind) {
      var n = its.filter(function (one) { return one.kind === kind; }).length;
      return n ? count(n, KIND_WORDS[kind], kind === "patch" ? "patches" : null).replace(/ /g, "\xa0") : null;
    }).filter(Boolean).join(", ");
  }

  function logLines(id) {
    return state.run.log.filter(function (one) { return !id || one.bundle === id; })
      .map(function (one, n) { return { at: one.at, text: one.text, n: n }; })
      .sort(function (a, b) { return (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || b.n - a.n; });
  }

  function live(newest) { return !offline && Date.now() - Date.parse(newest.at) < 5 * 60000; }

  function runView() {
    var run = state.run;
    var log = logLines();
    var ran = Math.round((Date.now() - Date.parse(run.started)) / 60000);
    var minutes = run.minutes_left || (ran > 0 ? ran : 0);
    var fallback = LANES.find(function (one) { return one[0] !== "merged" && inLane(one[0]).length; }) || LANES[4];
    var lane = ui.lane || (run.waiting ? "you" : fallback[0]);
    return h("div", { class: "view running", key: "run" },
      h("section", { class: "run-head" },
        h("div", { class: "run-words" },
          h("h1", { tabindex: "-1" }, state.declined_only ? "Bringing back what you declined" : "Bringing Release " + state.to + " into your copy"),
          log.length ? h("p", { class: "newest" }, h("span", { class: "pulse" + (live(log[0]) ? "" : " still") }), h("span", { key: log.length, class: "newest-line" }, log[0].text)) : null),
        h("div", { class: "run-sums" },
          minutes ? h("p", null, roll(minutes, "huge"), h("span", null, run.minutes_left ? ["estimated", h("br"), minutes === 1 ? "minute left" : "minutes left"] : [minutes === 1 ? "minute" : "minutes", h("br"), "so far"])) : null)),
      heldNotes("Claude gets " + (heldBack().length === 1 ? "it once you add it." : "them once you add them.")),
      h("div", { class: "run-body" },
        h("div", { class: "run-main" }, phone() ? laneTabs(lane) : progressMap(),
          h("section", { class: "lanes", key: "lanes", "aria-label": "Bundles" }, LANES.filter(function (one) { return !phone() || one[0] === lane; }).map(laneView)),
          phone() ? progressMap() : null),
        h("aside", { class: "run-side", "aria-label": "The session" }, mergeMenu(),
          h("section", { class: "log-card" }, h("h2", null, "What the session does"),
            h("p", { class: "quiet" }, "Started" + (run.started_by ? " by " + run.started_by : "") + (clock(run.started) ? " at " + clock(run.started) : "")), logView(log)))),
      sheet());
  }

  function laneTabs(lane) {
    return h("div", { class: "lane-tabs", key: "tabs", role: "tablist", "aria-label": "Columns", onkeydown: laneKeys }, LANES.map(function (one) {
      var held = inLane(one[0]).length;
      var on = one[0] === lane;
      return h("button", {
        type: "button", role: "tab", key: one[0], id: "lane-tab-" + one[0], class: one[0] === "you" && held ? "asks" : null, "aria-selected": on ? "true" : "false",
        "aria-controls": "lane-" + one[0], tabindex: on ? "0" : "-1", onclick: function () { ui.lane = one[0]; render(); }
      }, roll(held), h("span", null, one[1]));
    }));
  }

  function laneKeys(event) {
    var at = LANES.findIndex(function (one) { return "lane-tab-" + one[0] === document.activeElement.id; });
    var to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: LANES.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    ui.lane = LANES[(to + LANES.length) % LANES.length][0];
    render();
    byId("lane-tab-" + ui.lane).focus();
  }

  function laneView(lane) {
    var column = lane[0];
    var held = inLane(column);
    return h("section", { key: column, id: "lane-" + column, class: "lane " + column + (held.length ? "" : " empty"), role: phone() ? "tabpanel" : null, "aria-labelledby": phone() ? "lane-tab-" + column : "head-" + column },
      h("h2", { id: "head-" + column }, h("span", null, lane[1]), roll(held.length)),
      column === "you" && held.length ? h("p", { class: "quiet" }, "Tell Claude in the session once you merged one, and it goes on.") : null,
      held.length ? cards(column, held) : h("p", { class: "quiet" }, lane[2]));
  }

  function afterText(bundle) {
    var names = bundle.needs.map(findBundle).filter(function (one) { return one && one.stage !== "merged" && one.stage !== "dropped"; }).map(function (one) { return one.title; });
    return names.length ? "Starts once " + list(names) + (names.length === 1 ? " merges" : " merge") : "";
  }

  /* Queued cards that wait for the same thing say it once, above them. */
  function cards(column, held) {
    if (column !== "queued") return held.map(function (one, n) { return card(one, "", n === 0); });
    var waits = new Map();
    held.forEach(function (one) {
      var after = afterText(one);
      waits.set(after, (waits.get(after) || []).concat(one));
    });
    var shown = [];
    waits.forEach(function (group, after) {
      var shared = after && group.length > 1;
      if (shared) shown.push(h("p", { class: "flag shared", key: "why-" + after }, icon("clock"), h("span", { class: "wrap" }, after)));
      group.forEach(function (one) { shown.push(card(one, shared ? "" : after)); });
    });
    return shown;
  }

  function flags(bundle) {
    var its = bundleItems(bundle);
    var notes = its.reduce(function (sum, one) { return sum + waiting(one).length; }, 0);
    var fixed = bundle.finding && bundle.finding.status === "fixed";
    return [
      its.some(function (one) { return unseen(one).length; }) ? ["spark", "Claude answered"] : null,
      bundle.finding ? [fixed ? "check" : "pencil", fixed ? "Reviewer finding fixed" : "Reviewer finding, being fixed"] : null,
      bundle.touches ? ["person", "Touches " + met(bundle.touches)] : null,
      notes ? ["note", count(notes, "note") + " for Claude"] : null,
      its.some(function (one) { return one.script; }) ? ["terminal", "Renames in your files"] : null
    ].filter(Boolean).map(function (one) { return h("p", { class: "flag", key: one[1] }, icon(one[0]), h("span", null, one[1])); });
  }

  function card(bundle, after, first) {
    var id = "bundle-" + bundle.id;
    var column = bundle.column;
    var moving = column === "running" || column === "review";
    return h("article", { class: "bundle" + (ui.sheet === bundle.id ? " open" : ""), key: bundle.id, "data-glide": id },
      h("div", { class: "bundle-top" },
        h("h3", null, h("button", { type: "button", id: id, "aria-haspopup": "dialog", "aria-expanded": ui.sheet === bundle.id ? "true" : "false", onclick: function () { openSheet(bundle.id, id); } }, h("span", null, bundle.title))), pullLink(bundle.pr)),
      h("p", { class: "quiet" }, kindsOf(bundle), sizeText(bundle.size) ? [h("br"), sizeText(bundle.size)] : null),
      moving ? [track(bundle), h("p", { class: "stage" }, STAGES[bundle.stage] || bundle.stage)] : null,
      column === "you" ? h("p", { class: "why wrap" }, sentence(bundle.waits_because)) : null,
      after ? h("p", { class: "flag" }, icon("clock"), h("span", { class: "wrap" }, after)) : null,
      flags(bundle),
      column === "you" ? mergeLink(bundle, first ? "primary small" : "outline small") : null);
  }

  function mergeLink(bundle, look) {
    var url = bundle.pr && webAddress(bundle.pr.url);
    if (!url) return null;
    return h("a", { class: "button " + look, href: url, target: "_blank", rel: "noopener noreferrer" },
      h("span", null, bundle.stage === "failed" ? "Open on GitHub" : "Check and merge"), h("span", { class: "sr" }, ", " + bundle.title + ", opens GitHub in a new tab"), icon("out"));
  }

  function track(bundle, named) {
    var at = TRACK_AT[bundle.stage];
    return h("ol", { class: "track" + (named ? " named" : ""), "aria-hidden": named ? null : "true" }, TRACK.map(function (name, n) {
      return h("li", { class: n < at ? "past" : n === at ? "now" : null }, h("i"), named ? h("span", null, n === 5 && bundle.column === "you" ? "Your merge" : name) : null);
    }));
  }

  function mergeMenu() {
    var level = mergeLevel();
    var on = ui.menu === "merge";
    return h("section", { class: "who-merges" }, h("h2", { id: "merge-title" }, "Who merges"),
      h("div", { class: "menu-home" },
        h("button", { type: "button", class: "picker", id: "merge-button", "aria-haspopup": "menu", "aria-expanded": on ? "true" : "false", "aria-describedby": "merge-title", onclick: function () { toggleMenu("merge"); } }, h("span", null, level[1]), icon("down")),
        on ? h("div", { class: "menu", id: "merge-menu", role: "menu", "aria-label": "Who merges", onkeydown: menuKeys }, MERGE.map(function (one) {
          var picked = one[0] === level[0];
          return menuItem(picked ? "check" : null, one[1], one[2], function () {
            closeMenu(true);
            if (!picked) write("/api/settings", { merge: one[0] });
          }, { key: one[0], role: "menuitemradio", checked: picked ? "true" : "false" });
        })) : null),
      h("p", { class: "quiet" }, level[2]));
  }

  function logView(lines) {
    return lines.length ? h("ol", { class: "log scroll" }, lines.map(function (one) { return h("li", { key: one.n }, h("time", { datetime: one.at }, clock(one.at)), h("span", { class: "wrap" }, one.text)); })) : h("p", { class: "quiet" }, "Nothing yet.");
  }

  /* ---- A bundle in full, and the notes of a finished run ---- */

  var sheetHome = null;

  /* On a phone the sheet covers the page, so Back closes it. */
  function openSheet(name, from) {
    sheetHome = from;
    ui.sheet = name;
    ui.menu = null;
    if (phone()) history.pushState({ step: ui.step, sheet: true }, "", PATHS[ui.step]);
    render();
    focusOn(document.querySelector("#sheet h2"));
    markSeen();
  }

  function closeSheet() {
    if (history.state && history.state.sheet) {
      history.back();
      return;
    }
    ui.sheet = null;
    ui.fresh = {};
    render();
    focusOn(sheetHome && byId(sheetHome));
    flush(false);
  }

  function sheet() {
    if (ui.sheet === "notes") {
      return sheetShell("Notes and answers", null, null, state.items.filter(function (one) { return one.notes.length; }).map(function (one) {
        return h("section", { key: one.id }, h("h3", null, nameOf(one)), thread(one, true));
      }));
    }
    var bundle = ui.sheet && findBundle(ui.sheet);
    if (!bundle) return null;
    var you = bundle.column === "you";
    var size = [kindsOf(bundle), sizeText(bundle.size)].filter(Boolean).join(", ");
    return sheetShell(bundle.title,
      h("p", { class: "kicker" }, h("span", { class: you ? "warm" : null }, you ? "Needs you" : STAGES[bundle.stage] || bundle.stage), pullLink(bundle.pr)),
      [h("p", { class: "quiet" }, size), bundle.branch ? h("p", null, h("code", { class: "path" }, parts(bundle.branch))) : null],
      bundleBody(bundle));
  }

  function sheetShell(title, top, below, body) {
    return h("dialog", {
      class: "sheet", id: "sheet", key: "sheet", "aria-labelledby": "sheet-title",
      oncancel: function (event) {
        event.preventDefault();
        closeSheet();
      },
      onclick: function (event) { if (event.target === event.currentTarget) closeSheet(); }
    },
      h("header", null, h("div", { class: "sheet-top" }, top || h("span"), iconButton("cross", "Close", closeSheet)), h("h2", { id: "sheet-title", tabindex: "-1" }, title), below),
      h("div", { class: "sheet-body scroll" }, body));
  }

  function bundleBody(bundle) {
    var its = bundleItems(bundle);
    var merged = bundle.column === "merged";
    var after = bundle.column === "queued" && afterText(bundle);
    var picked = its.find(function (one) { return one.id === ui.picked[bundle.id]; }) || its[0];
    var log = logLines(bundle.id);
    return [
      bundle.column === "you" ? h("section", { class: "wait-box", key: "waits" }, h("p", { class: "wrap" }, sentence(bundle.waits_because)), mergeLink(bundle, "primary")) : null,
      after ? h("p", { class: "flag", key: "after" }, icon("clock"), h("span", null, after + ".")) : null,
      merged ? tooLate(bundle.items) : null,
      merged ? mergedLine(bundle) : bundle.stage in TRACK_AT ? h("div", { key: "track" }, track(bundle, true)) : null,
      bundle.finding ? findingView(bundle.finding) : null,
      (bundle.skipped || []).length ? h("section", { key: "skipped" }, h("h3", null, "Versions left alone"),
        h("ul", { class: "sheet-items" }, bundle.skipped.map(function (one, n) {
          return h("li", { key: n }, h("b", { class: "wrap" }, one.name), h("p", { class: "quiet" }, (one.yours ? "You have " + one.yours + ". " : "") + "Velta's is " + one.velta + ", in ", h("code", { class: "path" }, parts(one.file))));
        }))) : null,
      h("section", { key: "items" }, h("h3", null, count(its.length, "item") + " in this pull request"), h("ul", { class: "sheet-items" }, its.map(function (one) {
        return h("li", { key: one.id }, h("div", null, h("b", { class: "wrap" }, nameOf(one)), h("span", { class: "quiet" }, one.range)),
          h("p", { class: "quiet" }, KINDS[one.kind] || one.kind),
          one.touches ? one.touches.files.map(function (file) {
            return h("p", { class: "quiet" }, file.nature === "own-file" ? "Puts Velta's file in place of yours, " : "Carries your " + count(file.lines, "changed line") + " across in ", h("code", { class: "path" }, parts(file.path)));
          }) : null,
          thread(one, merged));
      }))),
      merged || !picked ? null : h("section", { class: "sheet-notes", key: "compose" }, h("h3", { id: "notes-title", tabindex: "-1" }, icon("note"), "Notes for Claude"),
        its.length > 1 ? h("span", { class: "select" }, h("select", { "aria-label": "The item the note is about", value: picked.id, onchange: function (event) { ui.picked[bundle.id] = event.target.value; render(); } },
          its.map(function (one) { return h("option", { value: one.id, key: one.id }, nameOf(one)); })), icon("down")) : null,
        composer(picked)),
      log.length ? h("section", { key: "log" }, h("h3", null, "What the session did here"), logView(log)) : null
    ];
  }

  function mergedLine(bundle) {
    var lines = bundle.touches ? carried(bundle.touches) : 0;
    var own = bundle.touches ? ownFiles(bundle.touches).length : 0;
    return h("p", { class: "flag", key: "merged" }, icon("check"), h("span", { class: "wrap" },
      bundle.merged_by ? "Confirmed and merged by " + bundle.merged_by + "." : "Merged by itself" + (bundle.finding ? ", after the session fixed the reviewer's finding." : "."),
      lines ? " The session resolved the " + count(lines, "line") + " you changed." : null,
      own ? " Velta's " + (own === 1 ? "file took" : own + " files took") + " the place of yours." : null));
  }

  function findingView(finding) {
    var fixed = finding.status === "fixed";
    return h("section", { key: "finding" }, h("h3", null, "The pull request reviewer raised a finding"), h("p", { class: "wrap" }, finding.text),
      h("p", { class: "quiet wrap" }, !fixed ? "The session is fixing it."
        : "Fixed by the session. " + (finding.fix ? sentence(finding.fix) + " " : "") + (finding.reported ? "Reported to Velta." : "Not reported to Velta.")));
  }

  /* ---- Done ---- */

  function doneView() {
    var done = state.done;
    var run = state.run || {};
    var alone = done.pulls.filter(function (one) { return !one.merged_by; }).length;
    var told = "Finished" + (day(run.finished) ? " " + day(run.finished) : "") + (done.minutes ? " in about " + count(done.minutes, "minute") : "") + (run.started_by ? ", started by " + run.started_by : "") + ".";
    return h("div", { class: "view done", key: "done" },
      h("section", { class: "landing" },
        h("div", null,
          h("p", { class: "from-to", "aria-hidden": "true" }, h("span", null, state.declined_only ? state.version : state.from), h("i"), h("b", null, state.declined_only ? done.version : done.brought_in)),
          h("h1", { tabindex: "-1" }, whole(done.version.charAt(0).toUpperCase() + done.version.slice(1)) + " is ready"),
          h("p", { class: "lead" }, state.declined_only ? "It took back what it declined before. " : "Release " + done.brought_in + " is brought in. ", told)),
        h("section", { class: "ask next-up" }, h("h2", null, "What happens next"), h("p", null, "In each project that follows this copy, run this to bring the new versions in."), command("/forge:bump", true))),
      h("div", { class: "after" },
        h("section", { class: "sheet-card ledger" },
          h("div", { class: "card-head" }, h("h2", null, done.taken.length ? count(done.taken.length, "item") + " in " + count(done.pulls.length, "pull request") : "Nothing was taken"),
            alone ? h("p", { class: "quiet" }, number(alone) + " merged " + (alone === 1 ? "by itself" : "by themselves")) : null),
          h("ul", null, done.pulls.map(pullRow))),
        h("div", { class: "kept-out" },
          h("div", { class: "card-head" }, h("h2", null, done.declined.length ? number(done.declined.length) + " declined" : "Nothing declined")),
          done.declined.length ? h("ul", null, done.declined.map(function (one) { return h("li", { key: one.id }, h("b", { class: "wrap" }, nameOf(one)), h("p", { class: "pre" }, whyNot(one.reason, item(one.id)))); })) : null,
          h("p", { class: "quiet" }, done.declined.length ? "Each comes back on the next board with what changed since. Run /forge:bump in this copy to take one back." : "Your copy holds everything Release " + done.brought_in + " brings."),
          support("Every item your copy holds has what it builds on."),
          tooLate(state.items.map(function (one) { return one.id; })),
          state.items.some(function (one) { return one.notes.length; }) ? h("button", { type: "button", class: "button outline", id: "open-notes", "aria-haspopup": "dialog", onclick: function () { openSheet("notes", "open-notes"); } }, icon("note"), h("span", null, "Notes and answers")) : null)),
      sheet());
  }

  function pullRow(pull) {
    var its = pull.items.map(function (id) { return state.done.taken.find(function (one) { return one.id === id; }); }).filter(Boolean);
    var single = its.length === 1 && nameOf(its[0]) === pull.title;
    return h("li", { key: pull.number }, pullLink(pull),
      h("div", null, h("b", { class: "wrap" }, pull.title, single ? h("i", null, its[0].version) : null),
        single ? null : h("p", null, its.map(function (one) { return h("span", { key: one.id }, nameOf(one), h("i", null, one.version)); }))),
      h("span", { class: "quiet who" }, pull.merged_by ? "Merged by " + pull.merged_by : "Merged by itself"));
  }

  /* ---- Before there is a state, and when there is trouble ---- */

  function gateView() {
    var left = drafts();
    return h("div", { class: "view leaving", key: "gate" }, h("section", { class: "arrive" }, h("span", { class: "seal plain-seal", "aria-hidden": "true" }, icon("lock")),
      h("h1", { tabindex: "-1" }, "Open the address the session printed"),
      h("p", { class: "lead" }, gate === "bad-key" ? "This page's key is no longer valid, since the board was stopped and opened again. The Claude session in your copy printed a new address for it."
        : "This address is missing the key that lets the page read your board. The Claude session in your copy printed the full address."),
      left.length ? h("section", { class: "unsent", key: "drafts" }, h("h2", null, "What you typed last is not saved yet"),
        h("p", { class: "quiet" }, "Open the new address in this tab to keep it, or copy it from here."), leftOver(left)) : null,
      h("p", { class: "quiet" }, "No longer there? Run this in the copy to open the board again. Your choices and notes are kept while your company owns the same release."),
      h("div", { class: "actions" }, command("/forge:bump"))));
  }

  function awayView() {
    return h("div", { class: "view leaving", key: "away" }, h("section", { class: "arrive" }, h("span", { class: "seal plain-seal", "aria-hidden": "true" }, icon("unplugged")),
      h("h1", { tabindex: "-1" }, "The board is not answering"),
      h("p", { class: "lead wrap" }, trouble || "Its server on this machine has stopped, or has not started yet. This page opens the board as soon as it answers."),
      trouble ? null : h("p", { class: "quiet" }, "Run this in your copy to bring it back."),
      trouble ? null : h("div", { class: "actions" }, command("/forge:board"))));
  }

  function loadingView() {
    return h("div", { class: "view coming loading", key: "loading" }, h("p", { class: "sr", role: "status" }, "Reading your board"),
      h("div", { class: "hero" }, h("div", null, h("i", { class: "bone short" }), h("i", { class: "bone title" }), h("i", { class: "bone title half" }), h("i", { class: "bone line" })), h("i", { class: "bone card" })),
      h("i", { class: "bone strip" }), h("i", { class: "bone sheet-bone" }));
  }

  /* A reason is part of the decision, so it waits while the board is with the session or closed. */
  function troubleBar() {
    var draft = state && typing();
    unsaved = unsaved && draft;
    var stuck = draft && !open() && drafts().some(function (one) { return one.kind === "reason"; });
    if (gate || !state || !(offline || unsaved || stuck)) return null;
    var words = !offline ? stuck
      ? [h("b", null, "Your reason is not saved, since the board is " + (state.phase === "closed" ? "closed." : "with your session.")), " It is saved once the board " + (state.phase === "closed" ? "is open again." : "comes back.")]
      : [h("b", null, "What you typed last is not saved yet."), " It is saved once you leave its field."]
      : [h("b", null, trouble || "The board's server is not answering."),
        draft ? " What you typed last is not saved yet, so keep this page open." : trouble ? null : " Your choices and notes are saved.",
        trouble ? null : " Run /forge:board in your copy to bring the board back. This page then works again, unless the session prints another address."];
    return h("div", { class: "trouble", role: "status", key: "trouble" }, icon("alert"), h("p", { class: "wrap" }, words));
  }

  /* ---- How this board works ---- */

  function openHowto() {
    ui.howto = true;
    ui.menu = null;
    render();
  }

  function closeHowto() {
    ui.howto = false;
    render();
  }

  function howtoView() {
    return [
      h("div", { class: "howto-head" }, h("h2", { id: "howto-title" }, "How this board works"), iconButton("cross", "Close", closeHowto)),
      h("ol", { class: "howto-steps" }, HOW.map(function (one) { return h("li", null, h("b", null, one[0]), h("p", null, one[1])); })),
      h("div", { class: "howto-more" },
        h("section", null, h("h3", null, "Notes for Claude"), h("p", null, "Leave one on any item. Then run ", h("code", null, "/forge:board"), " in the Claude session in this copy, and Claude answers on the item's card.")),
        h("section", { class: "keys" }, h("h3", null, "Keys"), h("dl", null, KEYS.map(function (one) { return h("div", null, h("dt", null, h("kbd", null, one[0])), h("dd", null, one[1])); }))))
    ];
  }

  /* ---- The page ---- */

  function render() {
    var before = places();
    var active = document.activeElement;
    var inside = byId("app").contains(active);
    var held = active && active.id;
    var menuHome = inside && active.closest(".menu-home");
    var views = { coming: comingView, decide: decideView, start: startView, run: runView, done: doneView };
    var body = gate ? gateView() : state ? views[ui.step]() : offline ? awayView() : loadingView();
    draw(byId("app"), [header(), troubleBar(), h("main", { key: "main", class: "main " + ui.way, "aria-busy": state || gate || offline ? null : "true" }, body)]);
    document.documentElement.dataset.step = gate || !state ? "none" : ui.step;
    showSheet();
    /* What held the focus can be gone: a card that moved to another column is a new node, and a step can end. */
    if (inside && document.activeElement === document.body) refocus(held, menuHome);
    showHowto();
    document.querySelectorAll("textarea").forEach(function (field) { if (field.forgeFit !== field.value) fit(field); });
    placeMessages();
    document.title = (gate || !state ? "" : (open() && state.counts.undecided ? "(" + state.counts.undecided + ") " : "") + STEPS[placeOf(ui.step)][1] + " - ") + "Migration board";
    glide(before);
    rollNumbers();
    keepDrafts();
  }

  function refocus(held, menuHome) {
    var home = menuHome && menuHome.isConnected && menuHome.querySelector("[aria-haspopup]");
    var next = (held && byId(held)) || home || (ui.step === "start" && byId("held"));
    if (next) focusOn(next);
    else focusHeading();
  }

  /* What speaks and what can be undone stays reachable while a sheet covers the page, and outlives that sheet. */
  function moveMessages(to) {
    [toasts, speaker].forEach(function (el) { if (el.parentNode !== to) to.appendChild(el); });
  }

  /* Beside the page on a wide screen, over it on a phone. */
  function showSheet() {
    var sheet = byId("sheet");
    if (sheet && !sheet.open) {
      if (phone()) sheet.showModal();
      else sheet.show();
    }
    moveMessages(sheet && sheet.matches(":modal") ? sheet : document.body);
  }

  function showHowto() {
    var dialog = byId("howto");
    draw(dialog, ui.howto ? howtoView() : []);
    if (ui.howto && !dialog.open) dialog.showModal();
    else if (!ui.howto && dialog.open) dialog.close();
  }

  byId("howto").addEventListener("close", function () { if (ui.howto) closeHowto(); });
  byId("howto").addEventListener("click", function (event) { if (event.target === event.currentTarget) closeHowto(); });

  document.addEventListener("pointerdown", function (event) { if (ui.menu && !event.target.closest(".menu-home")) closeMenu(); });

  document.addEventListener("keydown", function (event) {
    if (!state || gate || ui.howto || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    var field = event.target.closest && event.target.closest("textarea, select, input");
    if (event.key === "Escape") {
      event.preventDefault();
      escape(field);
    }
    else if (!field && !ui.menu) shortcut(event);
  });

  function escape(field) {
    if (ui.menu) closeMenu(true);
    else if (field && field.tagName === "TEXTAREA") field.blur();
    else if (ui.sheet) closeSheet();
  }

  function shortcut(event) {
    var name = event.key.toLowerCase();
    var undoable = messages.some(function (one) { return one.back; });
    var acts = { "?": openHowto };
    if (undoable) acts.z = undo;
    if (ui.step === "decide" && (!phone() || ui.pane)) {
      if (ui.item) {
        acts.t = function () { press("take"); };
        acts.d = function () { press("decline"); };
      }
      acts.j = acts.arrowdown = function () { step(1); };
      acts.k = acts.arrowup = function () { step(-1); };
    }
    if (!Object.prototype.hasOwnProperty.call(acts, name)) return;
    event.preventDefault();
    /* A key held down goes through the list, and decides one item only. */
    if (!event.repeat || /^[jk]$|^arrow/.test(name)) acts[name]();
  }

  function press(choice) {
    var button = byId("choose-" + choice);
    if (button && !calm()) button.animate([{ transform: "scale(.97)" }, { transform: "none" }], { duration: 180, easing: EASE });
    decide(ui.item, choice);
  }

  function step(by) {
    var order = rows();
    var at = order.indexOf(ui.item);
    var next = order[at < 0 ? 0 : at + by];
    if (next) openItem(next, true);
  }

  /* The key arrives in the fragment, which no server sees, and leaves the address bar at once. */
  function readKey() {
    var found = KEY_IN_HASH.exec(location.hash);
    if (found) {
      key = decodeURIComponent(found[1]);
      var wanted = /[#&]item=([^&]+)/.exec(location.hash);
      if (wanted) {
        ui.item = decodeURIComponent(wanted[1]);
        ui.pane = phone();
      }
      try { sessionStorage.setItem(KEY, key); } catch (error) { /* the page still works until it is reloaded */ }
      history.replaceState(history.state, "", location.pathname + location.search);
    } else if (!key) {
      try { key = sessionStorage.getItem(KEY); } catch (error) { key = null; }
    }
    gate = key ? null : "no-key";
  }

  window.addEventListener("hashchange", function () { readKey(); render(); poll(); });
  window.addEventListener("resize", function () { document.querySelectorAll("textarea").forEach(fit); placeMessages(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { poll(); if (state) { render(); markSeen(); } } });
  window.addEventListener("beforeunload", function (event) { if (typing()) event.preventDefault(); });
  phoneQuery.addEventListener("change", function () {
    if (!state) return;
    var sheet = byId("sheet");
    if (sheet) sheet.close();
    follow(state);
    render();
    markSeen();
    loadDiffs();
  });
  wideQuery.addEventListener("change", function () { if (state) render(); });
  setInterval(function () { if (state && ui.step === "run" && !document.hidden) render(); }, 30000);

  readKey();
  readDrafts();
  ui.step = stepFromPath();
  var place = history.state;
  if (place && place.step === "decide" && ui.step === "decide" && !ui.item && (place.pane || !phone())) {
    ui.item = place.item;
    ui.pane = phone();
  }
  history.replaceState({ step: ui.step, item: ui.item, pane: ui.pane, list: Boolean(ui.pane && place && place.list) }, "", location.pathname);
  render();
  loop();
}(window.Board));
