"use strict";

const STORAGE_KEY = "klaverjas-scorekeeper-v0.1";
const DEMO_STORAGE_KEY = "klaverjas-scorekeeper-testboompje";
const ARCHIVE_STORAGE_KEY = "klaverjas-scorekeeper-boompjesarchief";
const SCREEN_NUMBER_KEY = "klaverjas-scorekeeper-screen-numbers";
const SEATS = ["1", "2", "A", "B"];
const TABLE_ORDER = ["A", "2", "B", "1"];
const SUITS = ["♥", "♠", "♦", "♣"];
const ROEM_VALUES = [20, 40, 50, 70, 100];
const ROEM_NOTATION = {20: "I", 40: "II", 50: "V", 70: "VI", 100: "VV"};
const DURATIONS = [16, 8, 1000, 1500];
const NOTICE_DURATION_KEY = "klaverjas-scorekeeper-notice-duration";
const DEFAULT_TEAMS = ["WIJ", "ZIJ"];
const DEFAULT_PLAYERS = Object.fromEntries(SEATS.map(id => [id, "Speler " + id]));

function teamOf(seat) {
  return seat === "1" || seat === "2" ? 0 : 1;
}

function nextDealer(seat) {
  return TABLE_ORDER[(TABLE_ORDER.indexOf(seat) + 1) % TABLE_ORDER.length];
}

function newGameState() {
  return {
    version: 2, teams: [...DEFAULT_TEAMS], players: {...DEFAULT_PLAYERS}, duration: 16,
    started: false, firstDealer: "A", dealer: "A", current: null, rounds: [], correction: null
  };
}

function newRound(dealer) {
  return {dealer, suit: null, going: null, roem: [], points: null, event: null, stage: "deal"};
}

function legacyRound(raw, dealer, teams, players) {
  const seat = value => Number.isInteger(value) ? SEATS[value] : null;
  const round = newRound(seat(raw.dealer) || dealer);
  round.suit = raw.suit;
  round.going = seat(raw.goingPlayer);
  round.roem = (raw.roem || []).flatMap((amount, team) => amount ? [{team, amount, legacy: true}] : []);
  if (Number.isInteger(raw.cardPoints)) {
    round.points = {team: raw.goingTeam ?? teamOf(round.going), value: raw.cardPoints};
  }
  if (raw.type === "pit") round.event = {type: "pit", team: raw.scores[0] > raw.scores[1] ? 0 : 1};
  if (raw.type === "renounce") {
    const matches = SEATS.filter(id => raw.label === players[id] + " verzaakt");
    if (matches.length === 1) round.event = {type: "renounce", seat: matches[0]};
  }
  if (raw.type === "wet" && !round.points) {
    round.legacyNote = (teams[raw.scores[0] === 0 ? 0 : 1] || "") + " NAT";
  }
  round.stage = Array.isArray(raw.scores) ? "confirmed" : (raw.started ? "play" : "deal");
  if (raw.scores) {
    round.scores = raw.scores;
    round.resultType = raw.type || "normal";
    round.legacyNote ||= raw.label;
  }
  return round;
}

function loadGame(raw) {
  if (raw?.version === 2 && Array.isArray(raw.rounds)) return raw;
  const game = newGameState();
  if (!raw || raw.version !== 1) return game;
  game.teams = raw.teams || game.teams;
  SEATS.forEach((id, index) => { game.players[id] = raw.players?.[index] || game.players[id]; });
  // Keep the agreed duration of an already saved older game, even if it is no longer offered.
  game.duration = raw.pointTarget ?? raw.roundCount ?? 16;
  game.dealer = SEATS[raw.dealer] || "A";
  game.rounds = (raw.rounds || []).map(round => legacyRound(round, game.dealer, game.teams, game.players));
  game.firstDealer = game.rounds[0]?.dealer || game.dealer;
  game.started = Boolean(raw.started || raw.current || game.rounds.length);
  if (raw.current) {
    game.current = legacyRound(raw.current, game.dealer, game.teams, game.players);
    if (!raw.started && game.current.suit && game.current.going) game.current.stage = "play";
  }
  return game;
}

function roemTotals(entries) {
  const totals = [0, 0];
  for (const entry of entries) totals[entry.team] += entry.amount;
  return totals;
}

function cardTotals(points) {
  if (!points || ![0, 1].includes(points.team) || !Number.isInteger(points.value)
      || points.value < 0 || points.value > 162) return null;
  const cards = [0, 0];
  cards[points.team] = points.value;
  cards[1 - points.team] = 162 - points.value;
  return cards;
}

function calculateRound(round) {
  const roem = roemTotals(round.roem);
  const cards = cardTotals(round.points);
  const goingTeam = teamOf(round.going);
  let type = round.event?.type || "normal";
  let winner = null;
  let subject = null;

  if (type === "pit") winner = subject = round.event.team;
  else if (type === "renounce") winner = 1 - teamOf(round.event.seat);
  else {
    if (!cards) return null;
    const scores = cards.map((points, team) => points + roem[team]);
    if (scores[goingTeam] > scores[1 - goingTeam]) {
      return {type, scores, cards, roem, subject: goingTeam};
    }
    type = "wet";
    subject = goingTeam;
    winner = 1 - goingTeam;
  }

  const bonus = type === "pit" ? 100 : 0;
  const scores = [0, 0];
  scores[winner] = 162 + bonus + roem[0] + roem[1];
  return {type, scores, cards, roem, winner, subject, bonus};
}

function totals(rounds) {
  return rounds.reduce((sum, round) => sum.map((value, team) => value + round.scores[team]), [0, 0]);
}

function awardedRoemTotals(rounds) {
  const sum = [0, 0];
  for (const round of rounds) {
    const earned = roemTotals(round.roem || []);
    const type = round.resultType || round.event?.type;
    if (["pit", "wet", "renounce"].includes(type)) {
      const receivingTeam = round.scores[0] > round.scores[1] ? 0 : 1;
      sum[receivingTeam] += earned[0] + earned[1];
    } else {
      sum[0] += earned[0];
      sum[1] += earned[1];
    }
  }
  return sum;
}

function isGameFinished(game) {
  return game.duration >= 1000
    ? totals(game.rounds).some(score => score >= game.duration)
    : game.rounds.length >= game.duration;
}

function confirmRound(game) {
  const round = game.correction?.draft || game.current;
  if (round?.stage !== "review") return false;
  const result = calculateRound(round);
  if (!result) return false;
  const wasFinished = isGameFinished(game);

  const confirmed = {...round, stage: "confirmed", scores: result.scores, resultType: result.type};
  delete confirmed.legacyNote;
  if (game.correction) {
    const {index} = game.correction;
    game.rounds[index] = confirmed;
    if (index === 0) game.firstDealer = confirmed.dealer;
    game.correction = null;
  } else {
    game.rounds.push(confirmed);
    game.dealer = nextDealer(round.dealer);
    game.current = null;
  }
  if (!isGameFinished(game)) delete game.finishedAt;
  else if (!wasFinished) game.finishedAt = new Date().toISOString();
  return true;
}

function newDemoGame() {
  const game = newGameState();
  game.started = true;
  game.players = {"1": "Noor", "2": "Milan", A: "Eva", B: "Sam"};
  const gifts = [
    {going: "1", cards: 105, roem: [20, 40]},
    {going: "A", cards: 58, roem: [0, 20]},
    {going: "2", cards: 81, roem: [0, 0]},
    {going: "B", cards: 70, roem: [20, 50]},
    {going: "1", event: {type: "pit", team: 0}, roem: [50, 0]},
    {going: "A", cards: 113, roem: [0, 40]},
    {going: "2", cards: 63, roem: [20, 40]},
    {going: "B", cards: 83, roem: [20, 0]},
    {going: "1", event: {type: "renounce", seat: "2"}, roem: [20, 0]},
    {going: "A", cards: 72, roem: [0, 20]},
    {going: "2", cards: 92, roem: [40, 20]},
    {going: "B", cards: 49, roem: [20, 0]},
    {going: "1", cards: 115, roem: [20, 20]},
    {going: "A", cards: 78, roem: [20, 0]}
  ];
  gifts.forEach(({going, cards, event = null, roem}, index) => {
    game.current = {
      ...newRound(game.dealer), stage: "review", suit: SUITS[index % SUITS.length], going, event,
      points: cards === undefined ? null : {team: 0, value: cards},
      roem: roem.flatMap((amount, team) => amount ? [{team, amount}] : [])
    };
    confirmRound(game);
  });
  return game;
}

if (typeof module !== "undefined") {
  module.exports = {newGameState, newRound, loadGame, nextDealer, teamOf, cardTotals, roemTotals,
    calculateRound, totals, awardedRoemTotals, isGameFinished, confirmRound};
}

if (typeof document !== "undefined") init();

function init() {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  function readStoredGame(key) {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      return saved ? loadGame(saved) : null;
    } catch { return null; }
  }
  let regularGame = readStoredGame(STORAGE_KEY) || newGameState();
  const savedDemo = readStoredGame(DEMO_STORAGE_KEY);
  let demoActive = Boolean(savedDemo);
  let game = savedDemo || regularGame;
  let archivedGame = null;
  let archiveEntries = [];
  let archiveUnavailable = false;
  let overviewExportRows = [];
  let completePrintView = false;
  let screen = "home";
  let overviewBack = "home";
  let namesBack = null;
  let setupDraft = null;
  let nameTarget;
  let keypad = null;
  let noticeTimer;
  let wakeLock;
  let wakePending = false;
  const views = new Map(SCREEN_REGISTER.filter(view => view.status === "in gebruik").map(view => [view.key, view]));
  const dialogs = new Map();
  const observedDialogs = new WeakSet();
  let showNumbers = false;
  let noticeSeconds = 3;
  let picker;
  try { showNumbers = localStorage.getItem(SCREEN_NUMBER_KEY) === "true"; }
  catch { /* Numbering defaults to off when browser storage is unavailable. */ }
  try {
    const storedSeconds = Number(localStorage.getItem(NOTICE_DURATION_KEY));
    if (validNoticeSeconds(storedSeconds)) noticeSeconds = storedSeconds;
  } catch { /* The default remains available without local storage. */ }
  function validNoticeSeconds(value) {
    return Number.isInteger(value) && value >= 3 && value <= 10;
  }
  const roundInUse = () => game.correction?.draft || game.current;
  const roundNumber = () => (game.correction?.index ?? game.rounds.length) + 1;
  const number = value => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[char]));
  const teamName = team => escape(game.teams[team]);
  const playerLabel = id => {
    const name = game.players[id];
    return name === DEFAULT_PLAYERS[id] ? name : id + " · " + name;
  };
  const button = (label, action, style = "dark") =>
    '<button class="btn btn-' + style + '" data-action="' + action + '">' + label + '</button>';
  const isInProgress = () => game.started && (!isGameFinished(game) || Boolean(game.correction));

  function currentScreenKey() {
    if (screen === "overview" && completePrintView) return "complete-print";
    if (screen === "overview" && archivedGame) return "archived-overview";
    if (screen === "archive" && archiveUnavailable) return "archive-unavailable";
    if (screen === "setup" && namesBack) return "names";
    if (screen === "deal" && (game.correction || roundInUse()?.returnToPlay)) return "deal-edit";
    if (screen === "play") {
      if (game.correction) return "play-edit";
    }
    return screen;
  }

  function syncView() {
    const top = [...dialogs].reverse().find(([dialog]) => dialog.open);
    const key = top?.[1] || currentScreenKey();
    const host = top?.[0] || $("#app");
    const chrome = $("#view-chrome");
    const badge = $("#view-number");
    if (chrome.parentElement !== host) host.append(chrome);
    badge.hidden = !showNumbers;
    $("#app").classList.toggle("show-view-number", showNumbers);
    badge.textContent = "Scherm " + views.get(key).number;
  }

  function showDialog(selector, key) {
    const dialog = $(selector);
    if (!observedDialogs.has(dialog)) {
      observedDialogs.add(dialog);
      dialog.addEventListener("close", () => {
        if (!dialog.open) dialogs.delete(dialog);
        syncView();
      });
    }
    dialogs.delete(dialog);
    dialogs.set(dialog, key);
    if (!dialog.open) dialog.showModal();
    syncView();
  }

  function showStorageWarning() {
    const count = game.rounds.length;
    $("#storage-stand").innerHTML = '<p>Stand na ' + count + (count === 1 ? ' gift' : ' giften') + '</p>'
      + scoreCards(totals(game.rounds), standDetails(), "large-scores");
    showDialog("#storage-dialog", "storage-warning");
  }

  function save() {
    if (!demoActive) regularGame = game;
    try { saveGameState(game, demoActive); }
    catch { showStorageWarning(); }
  }

  function readArchive() {
    const saved = JSON.parse(localStorage.getItem(ARCHIVE_STORAGE_KEY));
    if (saved === null) return [];
    if (!Array.isArray(saved)) throw new Error("Ongeldig boompjesarchief");
    return saved;
  }

  function saveGameState(state, isTest = false) {
    const completed = isGameFinished(state);
    if (completed) {
      state.archiveId ||= globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random();
    }
    localStorage.setItem(isTest ? DEMO_STORAGE_KEY : STORAGE_KEY, JSON.stringify(state));
    if (!state.archiveId || state.correction) return;

    const entries = readArchive();
    const index = entries.findIndex(entry => entry.archiveId === state.archiveId);
    if (completed) {
      const {archiveId, duration, players, teams, rounds, startedAt, finishedAt} = state;
      const entry = {archiveId, duration, players, teams, rounds, startedAt, finishedAt, isTest};
      if (index === -1) entries.unshift(entry);
      else entries[index] = entry;
    } else if (index !== -1) {
      entries.splice(index, 1);
    }
    localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(entries));
  }

  function showArchive() {
    try {
      archiveEntries = readArchive();
      archiveUnavailable = false;
      $("#archive-status").textContent = archiveEntries.length ? "" : "Er zijn nog geen opgeslagen boompjes.";
    } catch {
      archiveEntries = [];
      archiveUnavailable = true;
      $("#archive-status").textContent = "Het boompjesarchief is niet beschikbaar.";
    }
    $("#archive-list").innerHTML = archiveEntries.map((entry, index) => {
      const names = SEATS.map(seat => escape(entry.players[seat])).join(" · ");
      const scores = totals(entry.rounds).map((score, team) => escape(entry.teams[team]) + " " + number(score));
      return '<li><button type="button" class="btn btn-dark" data-archive-index="' + index + '">'
        + (entry.isTest ? '<span class="archive-test-label">Testboompje</span>' : "") + "<strong>"
        + scores.join(" · ") + "</strong><span>" + names + "</span><small>"
        + escape(gameDateLabel(entry)) + "</small></button></li>";
    }).join("");
    show("archive");
  }

  async function syncWakeLock() {
    if (!isInProgress()) {
      if (wakeLock && !wakeLock.released) await wakeLock.release().catch(() => {});
      return;
    }
    if (!navigator.wakeLock || document.visibilityState !== "visible" || wakePending
        || (wakeLock && !wakeLock.released)) return;
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      if (!isInProgress()) await wakeLock.release();
    } catch { /* The browser can deny a screen lock. */ }
    finally { wakePending = false; }
  }

  function show(name) {
    if (name !== "overview" && completePrintView) {
      completePrintView = false;
      delete $("#screen-overview").dataset.printMode;
    }
    screen = name;
    $$(".screen").forEach(el => el.classList.toggle("active", el.id === "screen-" + name));
    if (name === "home") {
      $("#continue-game").hidden = !game.rounds.length;
      $("#demo-status").hidden = !demoActive;
    }
    if (name === "setup") renderSetup();
    if (name === "deal") renderDeal();
    if (name === "play") renderPlay();
    if (name === "review") renderReview();
    if (name === "overview") renderOverview();
    if (name === "final") renderFinal();
    syncView();
    window.scrollTo(0, 0);
    syncWakeLock();
  }

  function resume() {
    const round = roundInUse();
    if (game.correction) return show(round.stage);
    if (isGameFinished(game)) return show("final");
    if (round) return show(round.stage);
    show(game.started ? "deal" : "setup");
  }

  function renderSetup() {
    $("#setup-title").textContent = namesBack ? "Namen wijzigen" : "Nieuw boompje";
    $("#duration-panel").hidden = Boolean(namesBack);
    $("#save-setup").textContent = namesBack ? "Terug naar gift" : "Starten";
    const duration = $("#round-count");
    $("#duration-display").textContent = duration.selectedOptions?.[0]?.textContent || "16 giftjes";
    refreshNames();
  }

  function refreshNames() {
    const setup = setupDraft || game;
    $$('[data-edit^="team"]').forEach((el, team) => { el.firstChild.textContent = setup.teams[team] + " "; });
    SEATS.forEach((id, index) => {
      const name = setup.players[id];
      $("#player-" + index).textContent = name === DEFAULT_PLAYERS[id] ? name : id + " - " + name;
    });
  }

  function beginGame() {
    if (isInProgress()) {
      $("#continue-first-gift").hidden = game.rounds.length > 0;
      return showDialog("#confirm-new-dialog", "new-game-confirm");
    }
    if (!demoActive && isGameFinished(game)) {
      let saved = true;
      try { saveGameState(regularGame); }
      catch { saved = false; }
      $("#finished-confirm-text").textContent = saved
        ? "De uitslag staat bij Opgeslagen boompjes. Heb je die ook gedeeld of bewaard voor de wedstrijdleider?"
        : "Het boompje kon niet worden opgeslagen. Deel de uitslag of maak een schermafbeelding voordat je verdergaat.";
      return showDialog("#confirm-finished-dialog", "finished-confirm");
    }
    prepareNewGame();
  }

  function toggleDemo() {
    $("#info-dialog").close();
    setupDraft = null;
    namesBack = null;
    if (demoActive) {
      demoActive = false;
      game = regularGame;
      show("home");
      try { localStorage.removeItem(DEMO_STORAGE_KEY); }
      catch { showStorageWarning(); }
    } else {
      demoActive = true;
      game = newDemoGame();
      game.startedAt = new Date().toISOString();
      save();
      show("deal");
    }
  }

  function prepareNewGame() {
    setupDraft = newGameState();
    $("#round-count").value = "16";
    show("setup");
  }

  function saveSetup() {
    if (namesBack) return leaveSetup();
    const duration = Number($("#round-count").value);
    if (!DURATIONS.includes(duration)) return;
    game = setupDraft || newGameState();
    setupDraft = null;
    game.duration = duration;
    game.started = true;
    game.startedAt = new Date().toISOString();
    save();
    show("deal");
  }

  function leaveSetup() {
    const target = namesBack || "home";
    namesBack = null;
    setupDraft = null;
    show(target);
  }

  function draft() {
    if (game.correction) return game.correction.draft;
    game.current ||= newRound(game.dealer);
    return game.current;
  }

  function giftLabel() {
    const n = roundNumber();
    return game.duration >= 1000 ? "Gift " + n : "Gift " + n + " van " + game.duration;
  }

  function renderDeal() {
    const round = roundInUse();
    $("#deal-title").textContent = giftLabel() + (game.duration >= 1000 ? " · Doel " + number(game.duration) : "");
    const select = $("#dealer-select");
    select.innerHTML = TABLE_ORDER.map(id => '<option value="' + id + '">' + escape(playerLabel(id)) + "</option>").join("");
    select.value = round?.dealer || game.dealer;
    $("#dealer-display").textContent = playerLabel(select.value);
    $("#first-speaker").textContent = playerLabel(nextDealer(select.value));
    const picker = $("#player-picker");
    picker.innerHTML = [0, 1].map(team => '<div class="player-team team-' + team + '"><strong>'
      + teamName(team) + '</strong>' + SEATS.filter(id => teamOf(id) === team).map(id =>
        '<button data-going-player="' + id + '">' + escape(playerLabel(id)) + '</button>').join("") + "</div>").join("");
    $("#start-round").textContent = round?.returnToPlay ? "Terug naar gift " + roundNumber() : "Start gift " + roundNumber();
    $("#cancel-deal").hidden = !game.correction;
    updateDealSelection();
  }

  function updateDealSelection() {
    const round = roundInUse();
    const suits = $(".suit-picker");
    suits.classList.toggle("has-choice", Boolean(round?.suit));
    for (const el of $$("[data-suit]")) {
      const selected = el.dataset.suit === round?.suit;
      el.classList.toggle("selected", selected);
      el.setAttribute("aria-pressed", String(selected));
    }
    for (const el of $$("[data-going-player]")) {
      const selected = el.dataset.goingPlayer === round?.going;
      el.classList.toggle("selected", selected);
      el.classList.toggle("going-highlight", selected);
      el.setAttribute("aria-pressed", String(selected));
    }
    $("#player-picker").classList.toggle("has-choice", SEATS.includes(round?.going));
    $("#start-round").disabled = !(SUITS.includes(round?.suit) && SEATS.includes(round?.going));
  }

  function suitCard(suit) {
    const color = /[♥♦]/.test(suit) ? "red-suit" : "black-suit";
    return '<span class="suit-card ' + color + '">' + escape(suit) + '</span>';
  }

  function goingInfo(round) {
    const player = escape(game.players[round.going]);
    const goingTeam = teamOf(round.going);
    const team = teamName(goingTeam);
    const lead = escape(game.players[nextDealer(round.dealer)]);
    return '<div class="play-roles"><div class="going-highlight going-team-' + goingTeam + '"><strong>'
      + player + ' <span>' + team + '</span></strong><small>Gaat</small></div>'
      + '<p class="round-status">' + giftLabel() + '</p><div><strong>' + lead + '</strong><small>Komt uit</small></div></div>';
  }

  function scoreCards(values, details = ["", ""], extra = "", goingTeam = null) {
    return '<div class="score-columns ' + extra + '">' + values.map((value, team) =>
      '<div class="score-card ' + (team === 0 ? "us" : "them")
      + (team === goingTeam ? ' going-highlight' : '') + '"><h3>' + teamName(team)
      + '</h3><output>' + number(value) + '</output>' + details[team] + '</div>').join("") + '</div>';
  }

  function outcomeLabel(round, result) {
    if (result.type === "renounce") return escape(game.players[round.event.seat]) + " VERZAAKT";
    if (result.type === "wet") return teamName(result.subject) + " NAT";
    if (result.type === "pit") return teamName(result.winner) + " PIT";
    return teamName(result.subject) + " GEHAALD";
  }

  function renderMirror(round) {
    const roem = roemTotals(round.roem);
    if (game.correction) {
      $("#mirror-view").innerHTML = '<div class="correction-mirror"><h2>Roem Correctie</h2>'
        + scoreCards(roem, undefined, "correction-roem") + '</div>';
      return;
    }
    const player = escape(game.players[round.going]);
    const color = /[♥♦]/.test(round.suit) ? "red-suit" : "black-suit";
    let content = '<div class="mirror-layout"><div class="mirror-trump"><div class="suit-card ' + color
      + ' going-highlight"><strong>' + player + '</strong><span>' + escape(round.suit) + '</span></div></div><div class="mirror-roem">'
      + scoreCards(roem, undefined, "large-scores", teamOf(round.going)) + '</div></div>';
    if (round.event) {
      content += '<p class="mirror-outcome">' + outcomeLabel(round, calculateRound(round)) + '</p>';
    }
    $("#mirror-view").innerHTML = content;
  }

  function renderPlay() {
    const round = roundInUse();
    $("#play-heading").innerHTML = (game.correction
      ? '<h2 class="correction-title">Correctiescherm</h2>' : "")
      + goingInfo(round);
    renderMirror(round);
    renderPlayControls();
  }

  function renderPlayControls() {
    const round = roundInUse();
    const roem = roemTotals(round.roem);
    $("#play-input").innerHTML = '<h2 class="gold">ROEM</h2>' + scoreCards(roem, [0, 1].map(team =>
      '<div class="roem-buttons" data-team="' + team + '">' + ROEM_VALUES.map(value =>
        '<button data-roem="' + value + '">+' + value + '</button>').join("")
      + '<button class="pit-button" data-pit-team="' + team + '"' + (round.event ? " disabled" : "") + '>PIT</button></div>'),
      "", teamOf(round.going));
    const result = calculateRound(round);
    const eventControls = round.event
      ? '<div class="event-summary"><strong>' + outcomeLabel(round, result) + '</strong>' + button("Ongedaan maken", "undo-event") + '</div>'
      : button("Verzaakt", "renounce");
    $("#play-actions").innerHTML = button("Roem corrigeren", "edit-roem")
      + '<div class="play-action-grid"><div>' + eventControls + button("Gift wijzigen", "edit-gift") + '</div>'
      + button(round.event ? "Score controleren" : "Puntentelling", round.event ? "review" : "open-keypad", "yellow")
      + '</div><div class="secondary-actions play-navigation">' + button("Tussenstand", "stand")
      + (game.correction ? button("Namen wijzigen", "edit-names") : "") + button("Naar start", "go-home")
      + (game.correction ? button("Correctie annuleren", "cancel-edit") : "")
      + '</div>';
    syncView();
  }

  function renderKeypad() {
    const roem = roemTotals(roundInUse().roem);
    const fields = '<div class="score-columns card-fields entering">' + [0, 1].map(team => {
      const active = keypad.team === team;
      return '<button class="card-input ' + (active ? "manual" : "computed")
        + '" data-points-team="' + team + '" aria-pressed="' + active + '"><span>'
        + teamName(team) + '</span><strong>–</strong><small>' + (active ? 'Hier invoeren' : 'Automatisch') + '</small></button>';
    }).join("") + '</div>';
    const pitHint = roundInUse().event?.type === "pit"
      ? '<div class="keypad-pit"><span>PIT actief</span>' + button("PIT ongedaan maken", "undo-event") + '</div>' : "";
    const round = roundInUse();
    $("#points-body").innerHTML = '<p class="keypad-going"><span class="going-highlight">Gaat · '
      + escape(game.players[round.going]) + ' · ' + teamName(teamOf(round.going)) + '</span></p>'
      + '<h2 class="gold">Roem</h2>' + scoreCards(roem)
      + '<h2 class="gold">Behaalde punten</h2>' + fields
      + '<h2 class="gold">Totaal</h2>' + scoreCards(["–", "–"], undefined, "keypad-totals")
      + pitHint + '<div class="inline-keyboard" aria-label="Kaartpunten invoeren"><div class="keypad">'
      + ["1","2","3","4","5","6","7","8","9","clear","0","back"].map(key => {
        const label = {clear: "Wissen", back: "⌫"}[key] || key;
        return '<button data-key="' + key + '"' + (key === "back" ? ' aria-label="Laatste cijfer verwijderen"' : "") + ">" + label + "</button>";
      }).join("") + '</div><p id="key-error" class="error" aria-live="polite"></p><div class="modal-actions">'
      + button("Annuleren", "cancel-keypad") + button("Gereed", "done-keypad", "yellow") + '</div></div>';
    updateKeypadValues();
  }

  function openKeypad(team) {
    if (keypad?.team === team) return;
    const cards = cardTotals(keypad ? keypadPoints() : roundInUse().points);
    keypad = {team, value: cards ? String(cards[team]) : ""};
    renderKeypad();
    showDialog("#points-dialog", "keypad");
  }

  function keypadPoints() {
    return keypad?.value ? {team: keypad.team, value: Number(keypad.value)} : null;
  }

  function keyPress(key) {
    if (!keypad) return;
    if (key === "clear") keypad.value = "";
    else if (key === "back") keypad.value = keypad.value.slice(0, -1);
    else if (keypad.value.length < 3) keypad.value = (keypad.value + key).replace(/^0+(?=\d)/, "");
    updateKeypadValues();
    $("#key-error").textContent = "";
    if (keypad.invalid) {
      keypad.invalid = false;
      showDialog("#points-dialog", "keypad");
    }
  }

  function updateKeypadValues() {
    const round = roundInUse();
    const points = keypadPoints();
    const cards = cardTotals(points);
    const result = cards && calculateRound({...round, points});
    const roem = roemTotals(round.roem);
    for (const team of [0, 1]) {
      $('#points-body [data-points-team="' + team + '"] strong').textContent =
        team === keypad.team ? (keypad.value || "–") : (cards?.[team] ?? "–");
      $("#points-body .keypad-totals ." + (team === 0 ? "us" : "them") + " output").textContent =
        result?.type === "wet" ? (team === result.subject ? "NAT" : number(result.scores[team]))
          : cards ? number(cards[team] + roem[team]) : "–";
    }
  }

  function finishKeypad() {
    if (!keypad) return;
    const points = keypadPoints();
    if (!cardTotals(points)) {
      $("#key-error").textContent = "Vul 0 tot en met 162 in.";
      keypad.invalid = true;
      showDialog("#points-dialog", "keypad-error");
      return;
    }
    roundInUse().points = points;
    keypad = null;
    $("#points-dialog").close();
    setStage("review");
  }

  function showNotice(content, effect = "", {balloonCount = 0, afterClose, mirrorContent = content, team} = {}) {
    const notice = $("#table-notice");
    const playersOnly = effect === "roem" || effect === "pit" || effect === "warning";
    notice.dataset.effect = effect;
    if (team === undefined) delete notice.dataset.team;
    else notice.dataset.team = String(team);
    notice.dataset.layout = playersOnly ? "players" : "duo";
    const bursts = '<i class="firework"></i>'.repeat(effect === "pit" ? 5 : 3);
    const colors = ["#fb6684", "#ffc645", "#69d6fc", "#76ec98", "#d5a0ff"];
    const balloons = Array.from({length: balloonCount}, (_, index) => {
      const x = 5 + ((index * 37 + 13) % 87);
      return '<i class="balloon" style="--x:' + x + '%;--balloon:' + colors[index % colors.length]
        + ';--delay:' + (index % 8) * 90 + 'ms"></i>';
    }).join("");
    const celebration = effect === "roem" || effect === "pit"
      ? '<div class="celebration" aria-hidden="true">' + bursts + balloons + '</div>' : "";
    const warning = effect === "warning" ? '<span class="notice-warning-icon" aria-hidden="true">⚠</span>' : "";
    const mirror = $("#notice-mirror");
    const control = $("#notice-control");
    mirror.innerHTML = celebration + warning + mirrorContent;
    mirror.setAttribute("aria-hidden", String(!playersOnly));
    control.hidden = playersOnly;
    control.innerHTML = playersOnly ? "" : content;
    const noticeView = {roem: "roem", pit: "pit", warning: "renounce"}[effect] || "stand";
    showDialog("#table-notice", noticeView);
    clearTimeout(noticeTimer);
    if (!playersOnly) return;
    noticeTimer = setTimeout(() => {
      if (notice.open) notice.close();
      afterClose?.();
    }, noticeSeconds * 1000);
  }

  function addRoem(team, amount) {
    const round = roundInUse();
    round.roem.push({team, amount});
    renderPlay();
    showNotice('<p class="notice-name">' + teamName(team) + '</p><strong class="notice-number">+' + amount
      + '</strong><h2 class="notice-title">ROEM</h2>', "roem", {balloonCount: amount / 10, team});
    save();
  }

  function editRoem() {
    renderRoemLog();
    showDialog("#roem-dialog", "roem-edit");
  }

  function renderRoemLog() {
    const entries = roundInUse().roem;
    $("#roem-log").innerHTML = entries.length ? entries.map((entry, index) =>
      '<div class="roem-entry"><strong>' + teamName(entry.team) + ' · +' + entry.amount
      + (entry.legacy ? ' (eerder totaal)' : '') + '</strong><div class="modal-actions">'
      + '<button class="btn btn-dark" data-move-roem="' + index + '">Naar ' + teamName(1 - entry.team) + '</button>'
      + '<button class="btn btn-dark" data-remove-roem="' + index + '">Verwijder</button></div></div>').join("")
      : '<p>Geen roem toegevoegd.</p>';
  }

  function changeRoem(index, remove) {
    const entries = roundInUse().roem;
    if (!entries[index]) return;
    if (remove) entries.splice(index, 1);
    else entries[index].team = 1 - entries[index].team;
    save();
    renderPlay();
    renderRoemLog();
  }

  function registerEvent(event) {
    const round = roundInUse();
    if (round.event) return;
    round.event = event;
    renderPlay();
    const pit = event.type === "pit";
    const title = pit ? "PIT" : "VERZAAKT";
    const name = pit ? teamName(event.team) : escape(game.players[event.seat]);
    showNotice('<h2 class="notice-title">' + title + '</h2><p class="notice-name">' + name + '</p>', pit ? "pit" : "warning", {
      balloonCount: pit ? 20 : 0,
      team: pit ? event.team : teamOf(event.seat),
      afterClose: () => { if (screen === "play" && roundInUse() === round && round.event === event) setStage("review"); }
    });
    save();
  }

  function openRenounce() {
    if (roundInUse().event) return;
    $("#special-options").innerHTML = TABLE_ORDER.map(id => '<button type="button" data-offender="' + id + '">'
      + escape(playerLabel(id)) + ' (' + teamName(teamOf(id)) + ')</button>').join("");
    $("#special-preview").textContent = "";
    $("#save-special").disabled = true;
    delete $("#save-special").dataset.seat;
    showDialog("#special-dialog", "offender");
  }

  function resultDetails(result, team) {
    if (result.type === "normal") return '<p>(' + result.roem[team] + ')</p>';
    if (result.type === "wet" && result.subject === team) return '<p>0 punten</p>';
    if (result.winner !== team) return '<p>(0)</p>';
    const other = 1 - team;
    const terms = [...(result.bonus ? [result.bonus] : []), result.roem[team], result.roem[other]].join("+");
    return '<p>(' + terms + ')</p><small>162 kaartpunten'
      + (result.bonus ? ' · 100 pitbonus' : "") + ' · ' + result.roem[team] + ' eigen roem · '
      + result.roem[other] + ' van ' + teamName(other) + '</small>';
  }

  function renderReview() {
    const round = roundInUse();
    const result = calculateRound(round);
    const goingTeam = teamOf(round.going);
    const scores = result.scores.map((value, team) => result.type === "wet" && team === result.subject ? "NAT" : value);
    const content = '<p class="round-status">' + giftLabel() + '</p><h2 class="gold">' + outcomeLabel(round, result) + '</h2>'
      + scoreCards(scores, [0, 1].map(team => resultDetails(result, team) + (team === goingTeam
        ? '<p class="review-going">Gegaan:<br>' + escape(game.players[round.going]) + '</p>' : '')),
      "large-scores review-scores", goingTeam);
    $("#review-result").innerHTML = content;
    $("#review-mirror").innerHTML = content;
  }

  function setStage(stage) {
    draft().stage = stage;
    save();
    show(stage);
  }

  function acceptScore() {
    if (screen !== "review") return;
    const correcting = Boolean(game.correction);
    if (!confirmRound(game)) return;
    save();
    if (correcting) show("overview");
    else show(isGameFinished(game) ? "final" : "deal");
  }

  function standDetails() {
    return awardedRoemTotals(game.rounds).map(value => '<p class="stand-roem">(' + number(value) + ' roem)</p>');
  }

  function showStand() {
    const scores = totals(game.rounds);
    const [us, them] = scores;
    const done = game.rounds.length;
    const fixed = game.duration < 1000;
    const lead = us === them ? "Gelijke stand" : teamName(us > them ? 0 : 1) + " staat " + number(Math.abs(us - them)) + " punten voor.";
    const heading = '<h2>Tussenstand</h2><p>Na ' + done + (fixed ? " van " + game.duration : "") + ' giftjes</p>';
    const details = standDetails();
    const control = heading + scoreCards(scores, details, "large-scores") + '<p>' + lead + '</p>'
      + (fixed ? '<p>Nog ' + Math.max(game.duration - done, 0) + ' giftjes te spelen.</p>' : "")
      + button("Terug", "close-stand");
    showNotice(control, "", {mirrorContent: heading + scoreCards(scores, details, "large-scores stand-mirror-scores")});
  }

  function renderOverview() {
    $("#overview-title").textContent = completePrintView ? "Afdrukweergave" : "Puntenoverzicht";
    const source = archivedGame || game;
    const confirmed = source.rounds;
    const roundCount = source.duration < 1000 ? Math.max(source.duration, confirmed.length) : confirmed.length;
    const teamColumns = '<colgroup><col class="sheet-points-column"><col></colgroup>';
    const columns = '<colgroup><col class="sheet-gift-column"></colgroup>' + teamColumns.repeat(2);
    const teamHeaders = [0, 1].map(team => '<th colspan="2" scope="colgroup">' + escape(source.teams[team])
      + '<small>' + SEATS.filter(seat => teamOf(seat) === team).map(seat => escape(source.players[seat])).join("<br>")
      + '</small></th>').join("");
    const sums = [0, 1].map(() => ({points: 0, roem: 0}));
    const exportRows = [["Gift", "Ptn", "Roem", "Ptn", "Roem"]];
    let rows = "";
    for (let index = 0; index < roundCount; index++) {
      const round = confirmed[index];
      const gift = index + 1;
      if (!round) {
        rows += '<tr class="sheet-empty"><th scope="row">' + gift + '</th><td></td><td></td><td></td><td></td></tr>';
      } else {
        const type = round.resultType || calculateRound(round)?.type;
        const goingTeam = SEATS.includes(round.going) ? teamOf(round.going) : null;
        const receivingTeam = round.scores[0] > round.scores[1] ? 0 : 1;
        const transferred = ["pit", "wet", "renounce"].includes(type);
        const roem = awardedRoemTotals([round]);
        const entries = round.roem || [];
        const notation = ({amount}) => ROEM_NOTATION[amount] || number(amount);
        const giftLabel = archivedGame || completePrintView ? gift : '<button type="button" class="sheet-correct" data-round-index="' + index
          + '" aria-label="Gift ' + gift + ' corrigeren">' + gift + ' <span aria-hidden="true">✎</span></button>';
        const exportRow = [number(gift)];
        const cells = round.scores.map((score, team) => {
          const bonus = type === "pit" && team === receivingTeam ? 100 : 0;
          const points = score - roem[team] - bonus;
          const sheetRoem = roem[team] + bonus;
          sums[team].points += points;
          sums[team].roem += sheetRoem;
          const credited = entries.filter(entry => transferred ? team === receivingTeam : entry.team === team);
          const moved = (type === "wet" || type === "renounce") && team !== receivingTeam
            ? entries.filter(entry => entry.team === team) : [];
          const marks = bonus ? ['<strong class="sheet-pit">Pit</strong>', ROEM_NOTATION[bonus]] : [];
          marks.push(...credited.map(notation));
          marks.push(...moved.map(entry => '<s class="sheet-roem-transferred" title="' + number(entry.amount)
            + ' roem overgedragen">' + notation(entry) + '</s><span class="visually-hidden"> (overgedragen)</span>'));
          const pointLabel = type === "wet" && team !== receivingTeam ? "NAT" : number(points);
          const exportMarks = [...(bonus ? ["Pit", ROEM_NOTATION[bonus]] : []), ...credited.map(notation),
            ...moved.map(entry => "⁄" + notation(entry))];
          exportRow.push(pointLabel, exportMarks.join(" ") || "–");
          return '<td' + (team === goingTeam ? ' class="sheet-going"><span class="visually-hidden">Gegaan: </span>' : '>') + pointLabel
            + '</td><td title="' + number(sheetRoem) + ' toegekend in de roemkolom">'
            + (marks.length ? marks.join(" ") : '–') + '</td>';
        }).join("");
        exportRows.push(exportRow);
        rows += '<tr><th scope="row">' + giftLabel + '</th>' + cells + '</tr>';
      }
      if (gift % 4 === 0) {
        const complete = gift <= confirmed.length;
        rows += '<tr class="sheet-checkpoint"><th scope="row"><small>Controle</small>' + number(gift * 162) + '</th>'
          + sums.map(({points, roem}) => complete
            ? '<td>' + number(points) + '</td><td>' + number(roem) + '</td>'
            : '<td></td><td></td>').join("") + '</tr>';
      }
    }

    const summaryRow = (label, values) => '<tr><th scope="row">' + label + '</th>'
      + values.map(value => '<td colspan="2">' + number(value) + '</td>').join("") + '</tr>';
    const total = totals(confirmed);
    const summaries = [["Punten", sums.map(team => team.points)], ["Roem", sums.map(team => team.roem)], ["Totaal", total]];
    const footer = summaries.map(([label, values]) => summaryRow(label, values)).join("");
    overviewExportRows = [...exportRows, ...summaries.map(([label, values]) => [label, number(values[0]), "", number(values[1]), ""])];
    const printScale = Math.min(1, 24 / roundCount);
    $("#score-sheet").innerHTML = '<div class="sheet-wrap" style="--sheet-print-scale:' + printScale + '"><table class="score-sheet">'
      + columns + '<thead><tr><th rowspan="2" scope="col">Gift</th>' + teamHeaders + '</tr>'
      + '<tr><th scope="col">Punten</th><th scope="col">Roem</th><th scope="col">Punten</th><th scope="col">Roem</th></tr></thead>'
      + '<tbody>' + (rows || '<tr><td colspan="5">Nog geen giften gespeeld.</td></tr>') + '</tbody><tfoot>' + footer + '</tfoot></table></div>';
    const finished = isGameFinished(source);
    $("#complete-export").hidden = !finished;
    $("#complete-share-status").hidden = true;
    $("#score-hint").hidden = Boolean(archivedGame) || !confirmed.length;
    $("#overview-new-game").hidden = Boolean(archivedGame) || demoActive || !finished;
    renderMatchResult(source);
  }

  function matchResultRows(source) {
    const scores = totals(source.rounds);
    const seats = scores[1] > scores[0] ? ["A", "B", "1", "2"] : SEATS;
    return seats.map(seat => {
      const team = teamOf(seat);
      return {player: source.players[seat], team: source.teams[team], score: number(scores[team])};
    });
  }

  function gameDateLabel(source) {
    const start = Date.parse(source.startedAt);
    const end = Date.parse(source.finishedAt);
    const hasStart = Number.isFinite(start);
    const time = hasStart ? start : end;
    if (!Number.isFinite(time)) return "Speeldatum en -tijd onbekend";
    const date = new Intl.DateTimeFormat("nl-NL", {dateStyle: "long", timeStyle: "short"}).format(time);
    return (hasStart ? "Aanvang Boompje: " : "Einde Boompje: ") + date;
  }

  function renderMatchResult(source) {
    const section = $("#match-result");
    section.hidden = !isGameFinished(source);
    if (section.hidden) return;

    $("#match-result-title").textContent = isTestResult(source) ? "Wedstrijduitslag (testboompje)" : "Wedstrijduitslag";
    $("#match-players").innerHTML = matchResultRows(source).map(({player, team, score}) => {
      return "<tr><td>" + escape(player) + "</td><td>" + escape(team) + "</td><td>" + score + "</td></tr>";
    }).join("");
    $("#match-game-time").textContent = gameDateLabel(source);
    $("#match-share-status").hidden = true;
  }

  function isTestResult(source) {
    return archivedGame ? Boolean(source.isTest) : demoActive;
  }

  function alignedTable(rows, rightAligned, teamHeadings) {
    const clean = value => value.normalize().replace(/\s+/gu, " ").replaceAll("```", "ˋˋˋ");
    const cells = rows.map(row => row.map(clean));
    const widths = cells[0].map((_, column) => Math.max(...cells.map(row => [...row[column]].length)));
    const headings = teamHeadings?.map(clean);
    if (headings) {
      headings.forEach((name, team) => {
        const start = 1 + team * 2;
        const groupWidth = widths[start] + 2 + widths[start + 1];
        widths[start + 1] += Math.max(0, [...name].length - groupWidth);
      });
    }
    const lines = cells.map(row => row.map((value, column) => {
      const padding = " ".repeat(widths[column] - [...value].length);
      return rightAligned.includes(column) ? padding + value : value + padding;
    }).join("  ").trimEnd());
    if (headings) {
      const firstGroupWidth = widths[1] + widths[2] + 2;
      const firstTeamSpacing = firstGroupWidth - [...headings[0]].length + 2;
      lines.unshift(" ".repeat(widths[0] + 2) + headings[0] + " ".repeat(firstTeamSpacing) + headings[1]);
    }
    return "```" + lines.join("\n") + "```";
  }

  async function shareMatchResult(complete = false) {
    const source = archivedGame || game;
    if (screen !== "overview" || !isGameFinished(source)) return;
    const status = $(complete ? "#complete-share-status" : "#match-share-status");
    const title = (complete ? "Compleet overzicht Klaverjas" : "Wedstrijduitslag Klaverjas")
      + (isTestResult(source) ? " (testboompje)" : "");
    const rows = [["Naam", "Team", "Punten"], ...matchResultRows(source).map(({player, team, score}) => [player, team, score])];
    const lines = [title, alignedTable(rows, [2]), gameDateLabel(source)];
    if (complete) lines.push(
      alignedTable(overviewExportRows, [1, 3], source.teams),
      "Ptn = kaartpunten · ⁄ = overgedragen roem",
      "Roem: I = 20 · II = 40 · V = 50 · VI = 70 · VV = 100. Bij Pit telt VV als bonus."
    );
    const text = [...lines, "",
      "♠ Open Klaverjas Scorekeeper: " + $("#app-public-link").href,
      "☕ Trakteer Kees op koffie: " + $("#coffee-public-link").href
    ].join("\n");
    status.hidden = true;
    try {
      if (navigator.share) {
        await navigator.share({title, text});
        return;
      }
    } catch (error) {
      if (error.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = (complete ? "Overzicht" : "Uitslag") + " gekopieerd. Plak de tekst bijvoorbeeld in WhatsApp.";
    } catch {
      status.textContent = "Maak een schermafbeelding of gebruik Afdrukken / PDF.";
    }
    status.hidden = false;
  }

  function printMatchResult() {
    if (screen !== "overview" || !isGameFinished(archivedGame || game)) return;
    if ($("#result-pdf-dialog").open) $("#result-pdf-dialog").close();
    window.print();
  }

  async function downloadMatchPdf() {
    const source = archivedGame || game;
    if (screen !== "overview" || !isGameFinished(source)) return;
    const complete = completePrintView;
    const status = $(complete ? "#complete-pdf-status" : "#result-pdf-status");
    const links = $$(".report-promos a").map(link => ({
      url: link.href, label: link.querySelector("span").textContent, image: link.querySelector("img")
    }));
    status.hidden = true;
    try {
      if (links.some(({image}) => !image.complete || !image.naturalWidth)) {
        await Promise.all(links.map(({image}) => image.decode()));
      }
      const report = makeKlaverjasPdf({
        title: $("#match-result-title").textContent, date: gameDateLabel(source), players: matchResultRows(source),
        teams: source.teams, scoreRows: complete ? overviewExportRows : [],
        legend: "I = 20 · II = 40 · V = 50 · VI = 70 · VV = 100. Pitbonus: VV. / = overgedragen roem.",
        links
      });
      const url = URL.createObjectURL(report);
      const link = document.createElement("a");
      link.href = url;
      link.download = (complete ? "klaverjas-compleet-overzicht" : "klaverjas-wedstrijduitslag") + ".pdf";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      status.textContent = "PDF opslaan is niet gelukt. Probeer het nog een keer of kies Afdrukken.";
      status.hidden = false;
    }
  }

  function openCompletePrint() {
    if (screen !== "overview" || !isGameFinished(archivedGame || game)) return;
    completePrintView = true;
    $("#screen-overview").dataset.printMode = "complete";
    renderOverview();
    $("#complete-pdf-status").hidden = true;
    syncView();
    window.scrollTo(0, 0);
    $("#print-report-now").focus();
  }

  function closeCompletePrint() {
    completePrintView = false;
    delete $("#screen-overview").dataset.printMode;
    renderOverview();
    syncView();
    $("#open-print-report").focus();
  }

  async function shareApp() {
    const status = $("#share-app-status");
    const link = $("#app-public-link");
    const url = link.href;
    status.hidden = true;
    try {
      if (navigator.share) {
        await navigator.share({title: "Klaverjas Scorekeeper", url});
        return;
      }
    } catch (error) {
      if (error.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      status.textContent = "App-link gekopieerd.";
    } catch {
      status.textContent = "Kopieer de link bij de QR-code van Klaverjas Scorekeeper.";
      link.focus();
    }
    status.hidden = false;
  }

  function openCorrection(index) {
    if (archivedGame || completePrintView || game.correction || !game.rounds[index]) return;
    const copy = JSON.parse(JSON.stringify(game.rounds[index]));
    copy.stage = "play";
    game.correction = {index, draft: copy};
    save();
    show("play");
  }

  function cancelCorrection() {
    game.correction = null;
    keypad = null;
    save();
    show("overview");
  }

  function renderFinal() {
    const sum = totals(game.rounds);
    $("#leave-demo-final").hidden = !demoActive;
    const roem = awardedRoemTotals(game.rounds);
    for (const team of [0, 1]) {
      $("#final-team" + team).textContent = game.teams[team];
      $("#final-total" + team).textContent = number(sum[team]);
      $("#final-roem" + team).textContent = "(" + number(roem[team]) + ")";
    }
    const difference = Math.abs(sum[0] - sum[1]);
    const winner = sum[0] > sum[1] ? 0 : 1;
    const winnerName = game.teams[winner];
    const verb = DEFAULT_TEAMS.includes(winnerName.toUpperCase()) ? " hebben gewonnen met " : " wint met ";
    $("#winner-ribbon").textContent = difference === 0 ? "Gelijke eindstand"
      : winnerName + verb + number(difference)
        + (difference === 1 ? " punt verschil" : " punten verschil");
  }

  function editName(target) {
    nameTarget = target;
    const isTeam = target.startsWith("team");
    const index = Number(target.slice(-1));
    $("#name-dialog-title").textContent = isTeam ? "Teamnaam wijzigen" : "Naam van speler " + SEATS[index];
    const setup = setupDraft || game;
    $("#name-input").value = isTeam ? setup.teams[index] : setup.players[SEATS[index]];
    showDialog("#name-dialog", isTeam ? "team-name" : "player-name");
    $("#name-input").select();
  }

  function saveName() {
    const value = $("#name-input").value.trim();
    $("#name-dialog").close();
    if (!value) return;
    const index = Number(nameTarget.slice(-1));
    const setup = setupDraft || game;
    if (nameTarget.startsWith("team")) setup.teams[index] = value;
    else setup.players[SEATS[index]] = value;
    if (!setupDraft) save();
    refreshNames();
  }

  function message(key, title, html) {
    $("#message-title").textContent = title;
    $("#message-body").innerHTML = html;
    showDialog("#message-dialog", key);
  }

  function chooseOption(key, title, select, apply) {
    picker = {select, apply};
    $("#picker-title").textContent = title;
    $("#picker-choices").innerHTML = Array.from(select.options).map(option =>
      '<button type="button" data-picker-value="' + escape(option.value) + '" aria-pressed="'
      + (option.value === select.value) + '">' + escape(option.textContent) + "</button>").join("");
    showDialog("#picker-dialog", key);
  }

  function setDealer(id) {
    if (!SEATS.includes(id)) return;
    draft().dealer = id;
    if (!game.correction) {
      game.dealer = id;
      if (!game.rounds.length) game.firstDealer = id;
    }
    $("#first-speaker").textContent = playerLabel(nextDealer(id));
    $("#dealer-display").textContent = playerLabel(id);
    save();
  }

  const actions = {
    "new-game": beginGame,
    "confirm-new": () => { $("#confirm-new-dialog").close(); prepareNewGame(); },
    "confirm-finished": () => { $("#confirm-finished-dialog").close(); prepareNewGame(); },
    "continue-first-gift": () => { $("#confirm-new-dialog").close(); resume(); },
    "toggle-demo": toggleDemo,
    "cancel-name": () => $("#name-dialog").close(),
    "choose-duration": () => chooseOption("duration-options", "Spelduur", $("#round-count"), renderSetup),
    "choose-dealer": () => chooseOption("dealer-options", "Deler", $("#dealer-select"), setDealer),
    "continue-game": resume,
    "go-home": () => show("home"),
    "setup-back": leaveSetup,
    "save-setup": saveSetup,
    "leave-deal": () => {
      const round = roundInUse();
      if (round?.returnToPlay && round.suit && round.going) {
        delete round.returnToPlay;
        setStage("play");
      }
      else if (game.correction) cancelCorrection();
      else show("home");
    },
    "start-round": () => {
      const round = roundInUse();
      if (!round?.going || !round.suit) return;
      delete round.returnToPlay;
      setStage("play");
    },
    "stand": showStand,
    "close-stand": () => $("#table-notice").close(),
    "edit-names": () => { namesBack = screen; show("setup"); },
    "edit-gift": () => { roundInUse().returnToPlay = true; setStage("deal"); },
    "edit-roem": editRoem,
    "renounce": openRenounce,
    "undo-event": () => { roundInUse().event = null; save(); renderPlay(); if (keypad) renderKeypad(); },
    "open-keypad": () => openKeypad(roundInUse().points?.team ?? teamOf(roundInUse().going)),
    "cancel-keypad": () => { keypad = null; $("#points-dialog").close(); },
    "done-keypad": finishKeypad,
    "review": () => { if (calculateRound(roundInUse())) setStage("review"); },
    "reject-score": () => setStage("play"),
    "accept-score": acceptScore,
    "cancel-edit": cancelCorrection,
    "show-overview": () => { overviewBack = screen; show("overview"); },
    "open-archive": () => { $("#info-dialog").close(); showArchive(); },
    "archive-back": () => { show("home"); actions["show-info"](); },
    "share-app": shareApp,
    "open-promotion": () => {
      $("#share-app-status").hidden = true;
      showDialog("#promotion-dialog", "promotion");
    },
    "share-match-result": shareMatchResult,
    "print-match-result": () => printMatchResult(),
    "open-result-pdf": () => {
      $("#result-pdf-status").hidden = true;
      showDialog("#result-pdf-dialog", "result-pdf");
    },
    "download-pdf": downloadMatchPdf,
    "share-complete-overview": () => shareMatchResult(true),
    "print-complete-overview": openCompletePrint,
    "overview-back": () => {
      if (completePrintView) return closeCompletePrint();
      if (archivedGame) {
        archivedGame = null;
        return showArchive();
      }
      show(overviewBack === "final" && !isGameFinished(game) ? "home" : overviewBack);
    },
    "overview-next": resume,
    "show-rules": () => message("rules", "Korte spelregels",
      "<p>Een gift bevat 162 kaartpunten. Het gaande team is nat bij een lagere of gelijke score inclusief roem. Bij nat en verzaken gaan alle kaartpunten en roem naar de tegenpartij. Een pit geeft bovendien 100 extra punten.</p>"
      + '<p><a class="rules-link" href="https://www.kaartbondnederland.nl/regelgeving/statuten/spelreglement-klaverjassen" target="_blank" rel="noopener noreferrer">Spelreglement van Kaartbond Nederland</a></p>'),
    "show-help": () => message("help", "Bedieningshulp",
      '<dl class="help-steps">'
      + '<div><dt>Een boompje starten</dt><dd>Kies bij Nieuw Boompje de spelduur en vul de namen in. Controleer de deler, kies troef en geef aan wie gaat.</dd></div>'
      + '<div><dt>Roem en punten invoeren</dt><dd>Tik bij het juiste team op de roem of op PIT. Kies na de gift Puntentelling en vul voor één team de kaartpunten in. Controleer de uitslag en tik op JA om de gift te boeken.</dd></div>'
      + '<div><dt>Een gift corrigeren</dt><dd>Tik in het puntenoverzicht op het potlood bij de gift. Pas de invoer aan en bevestig de nieuwe uitslag met JA.</dd></div>'
      + '<div><dt>De uitslag delen of terugvinden</dt><dd>Kies bij de einduitslag Puntenoverzicht / Deel Uitslag. Deel de uitslag of sla een PDF op. Afgeronde boompjes vind je via i → Opgeslagen boompjes.</dd></div>'
      + '</dl><p class="help-storage">Als je de websitegegevens wist, verdwijnt ook het lokale archief.</p>'
      + '<div class="help-install"><h3>Op je beginscherm zetten</h3><dl class="help-steps">'
      + '<div><dt>iPhone · Safari</dt><dd>Open de scorekeeper in Safari. Open het deelmenu, kies Zet op beginscherm, schakel Open als webapp in en tik op Voeg toe.</dd></div>'
      + '<div><dt>Android · Chrome</dt><dd>Open de scorekeeper in Chrome. Tik op ⋮, kies Installeren en snelkoppeling maken en daarna Snelkoppeling maken of Installeren, afhankelijk van wat Chrome toont.</dd></div>'
      + '</dl></div>'),
    "show-info": () => {
      $("#screen-number-setting").checked = showNumbers;
      $("#notice-duration").value = String(noticeSeconds);
      $("#info-version").textContent = $('meta[name="app-version"]').content;
      $("#demo-action").textContent = demoActive ? "Testboompje verlaten" : "Start testboompje bij gift 15";
      showDialog("#info-dialog", "info");
    }
  };

  document.addEventListener("click", event => {
    const el = event.target.closest("button");
    if (!el || el.disabled) return;
    const d = el.dataset;
    if (d.action) actions[d.action]?.();
    else if (d.archiveIndex !== undefined && screen === "archive") {
      archivedGame = archiveEntries[Number(d.archiveIndex)] || null;
      if (archivedGame) show("overview");
    }
    else if (d.pickerValue !== undefined && picker) {
      picker.select.value = d.pickerValue;
      $("#picker-dialog").close();
      picker.apply(picker.select.value);
    }
    else if (d.edit) editName(d.edit);
    else if (d.roundIndex !== undefined) openCorrection(Number(d.roundIndex));
    else if (d.suit) { draft().suit = d.suit; save(); updateDealSelection(); }
    else if (d.goingPlayer) { draft().going = d.goingPlayer; save(); updateDealSelection(); }
    else if (d.pointsTeam !== undefined) openKeypad(Number(d.pointsTeam));
    else if (d.key) keyPress(d.key);
    else if (d.roem) addRoem(Number(el.parentElement.dataset.team), Number(d.roem));
    else if (d.pitTeam !== undefined) registerEvent({type: "pit", team: Number(d.pitTeam)});
    else if (d.moveRoem !== undefined) changeRoem(Number(d.moveRoem), false);
    else if (d.removeRoem !== undefined) changeRoem(Number(d.removeRoem), true);
    else if (d.offender) {
      $("#save-special").dataset.seat = d.offender;
      $("#save-special").disabled = false;
      $("#special-preview").textContent = game.players[d.offender] + " heeft verzaakt.";
      $$("[data-offender]").forEach(option => option.classList.toggle("selected", option === el));
    }
  });

  $("#dealer-select").addEventListener("change", event => setDealer(event.target.value));
  $("#screen-number-setting").addEventListener("change", event => {
    showNumbers = event.target.checked;
    try { localStorage.setItem(SCREEN_NUMBER_KEY, String(showNumbers)); }
    catch { showStorageWarning(); }
    syncView();
  });
  $("#notice-duration").addEventListener("change", event => {
    const value = Number(event.target.value);
    if (!validNoticeSeconds(value)) return;
    noticeSeconds = value;
    try { localStorage.setItem(NOTICE_DURATION_KEY, String(value)); }
    catch { showStorageWarning(); }
  });
  $("#save-special").addEventListener("click", event => {
    const seat = event.target.dataset.seat;
    if (!SEATS.includes(seat)) return;
    $("#special-dialog").close();
    registerEvent({type: "renounce", seat});
  });
  $("#name-dialog form").addEventListener("submit", event => {
    event.preventDefault();
    saveName();
  });
  $("#table-notice").addEventListener("cancel", event => {
    if (event.target.dataset.layout === "players") event.preventDefault();
  });
  $("#points-dialog").addEventListener("close", () => { if (!$("#points-dialog").open) keypad = null; });
  document.addEventListener("visibilitychange", syncWakeLock);
  $("#round-count").value = "16";
  for (const [state, isTest] of [[regularGame, false], [savedDemo, true]]) {
    if (!state || !isGameFinished(state) || state.correction) continue;
    try { saveGameState(state, isTest); }
    catch { if (state === game) showStorageWarning(); }
  }
  show("home");
}
