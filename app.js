"use strict";

const STORAGE_KEY = "klaverjas-scorekeeper-v0.1";
const DEFAULT_STATE = Object.freeze({
  version: 1,
  teams: ["WIJ", "ZIJ"],
  players: ["Speler 1", "Speler 2", "Speler A", "Speler B"],
  roundCount: 16,
  dealer: 3,
  current: null,
  rounds: [],
  finished: false
});

function cleanState(raw = {}) {
  return {
    ...DEFAULT_STATE,
    ...raw,
    teams: Array.isArray(raw.teams) && raw.teams.length === 2 ? raw.teams.map((x, i) => String(x || DEFAULT_STATE.teams[i]).slice(0, 24)) : [...DEFAULT_STATE.teams],
    players: Array.isArray(raw.players) && raw.players.length === 4 ? raw.players.map((x, i) => String(x || DEFAULT_STATE.players[i]).slice(0, 24)) : [...DEFAULT_STATE.players],
    rounds: Array.isArray(raw.rounds) ? raw.rounds.filter(Boolean) : [],
    current: raw.current || null
  };
}

function teamForPlayer(playerIndex) { return playerIndex < 2 ? 0 : 1; }
function opposingTeam(team) { return team === 0 ? 1 : 0; }
function sumRoem(roem) { return (Number(roem?.[0]) || 0) + (Number(roem?.[1]) || 0); }

function calculateNormal(goingTeam, cardPoints, roem = [0, 0]) {
  const points = Number(cardPoints);
  if (!Number.isInteger(points) || points < 0 || points > 162) throw new RangeError("Kaartpunten moeten 0 t/m 162 zijn.");
  const scores = [0, 0];
  const other = opposingTeam(goingTeam);
  scores[goingTeam] = points + (Number(roem[goingTeam]) || 0);
  scores[other] = 162 - points + (Number(roem[other]) || 0);
  return scores;
}

function calculateSpecial(type, selected, roem = [0, 0]) {
  const allRoem = sumRoem(roem);
  const scores = [0, 0];
  if (type === "renounce") {
    const offenderTeam = teamForPlayer(selected);
    scores[opposingTeam(offenderTeam)] = 162 + allRoem;
  } else if (type === "wet") {
    scores[opposingTeam(selected)] = 162 + allRoem;
  } else if (type === "pit") {
    scores[selected] = 162 + 100 + allRoem;
  } else {
    throw new Error("Onbekende bijzonderheid.");
  }
  return scores;
}

function totals(rounds) {
  return rounds.reduce((sum, round) => [sum[0] + Number(round.scores?.[0] || 0), sum[1] + Number(round.scores?.[1] || 0)], [0, 0]);
}

function nextDealer(currentDealer) { return (Number(currentDealer) + 1) % 4; }

if (typeof module !== "undefined" && module.exports) {
  module.exports = { cleanState, teamForPlayer, opposingTeam, calculateNormal, calculateSpecial, totals, nextDealer };
}

if (typeof document !== "undefined") {
  let state = loadState();
  let activeScreen = "home";
  let overviewOrigin = "home";
  let nameTarget = null;
  let pointsValue = "";
  let specialType = null;
  let specialSelection = null;
  let specialCorrectionIndex = null;
  let correctionIndex = null;
  let intermissionTimer = null;
  let wakeLock = null;
  let holdTimer = null;

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

  function loadState() {
    try { return cleanState(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")); }
    catch { return cleanState(); }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function showScreen(name) {
    activeScreen = name;
    $$(".screen").forEach((el) => el.classList.toggle("active", el.id === `screen-${name}`));
    if (name === "setup") renderSetup();
    if (name === "deal") renderDeal();
    if (name === "play") renderPlay();
    if (name === "overview") renderOverview();
    if (name === "final") renderFinal();
    window.scrollTo(0, 0);
  }

  function renderSetup() {
    $("#round-count").value = String(state.roundCount);
    $$('[data-edit^="team"]').forEach((el, i) => { el.firstChild.textContent = `${state.teams[i]} `; });
    state.players.forEach((name, i) => { $(`#player-${i}`).textContent = name; });
  }

  function roundNumber() { return state.rounds.length + 1; }

  function renderDeal() {
    const n = roundNumber();
    $("#deal-title").textContent = `Gift ${n} van ${state.roundCount}`;
    $("#dealer-name").textContent = state.players[state.dealer];
    $("#first-speaker").textContent = state.players[nextDealer(state.dealer)];
    $("#start-round").textContent = `Start gift ${n}`;
    const picker = $("#player-picker");
    picker.innerHTML = state.players.map((name, i) => `<button data-going-player="${i}">${escapeHtml(name)} <small>(${escapeHtml(state.teams[teamForPlayer(i)])})</small></button>`).join("");
    $$("[data-suit]").forEach((el) => el.classList.toggle("selected", el.dataset.suit === state.current?.suit));
    updateGoingSelection();
  }

  function updateGoingSelection() {
    $$('[data-going-player]').forEach((el) => el.classList.toggle("selected", Number(el.dataset.goingPlayer) === state.current?.goingPlayer));
    $("#start-round").disabled = !(state.current?.suit && Number.isInteger(state.current?.goingPlayer));
  }

  function renderPlay() {
    if (!state.current) return showScreen("deal");
    const t = totals(state.rounds);
    const goingTeam = teamForPlayer(state.current.goingPlayer);
    $("#round-status").textContent = `Gift ${roundNumber()}/${state.roundCount} · Stand ${t[0]} – ${t[1]}`;
    $("#play-suit").textContent = state.current.suit;
    $("#play-suit").style.color = /[♥♦]/.test(state.current.suit) ? "#e12632" : "#111";
    $("#going-label").textContent = `${state.teams[goingTeam]} – ${state.players[state.current.goingPlayer]}`;
    [0,1].forEach((i) => {
      $(`#play-team${i}`).textContent = state.teams[i];
      $(`#roem${i}`).textContent = state.current.roem[i];
    });
    $("#mirror-view").innerHTML = `<p class="round-status">Gift ${roundNumber()}/${state.roundCount} · Stand ${t[0]} – ${t[1]}</p><div class="going-card"><span class="suit-card" style="color:${/[♥♦]/.test(state.current.suit) ? "#e12632" : "#111"}">${state.current.suit}</span><div><small>GAAT</small><strong>${escapeHtml(state.teams[goingTeam])} – ${escapeHtml(state.players[state.current.goingPlayer])}</strong></div></div><h2 class="gold">ROEM</h2><div class="score-columns"><section class="score-card us"><h3>${escapeHtml(state.teams[0])}</h3><output>${state.current.roem[0]}</output></section><section class="score-card them"><h3>${escapeHtml(state.teams[1])}</h3><output>${state.current.roem[1]}</output></section></div>`;
  }

  function renderOverview() {
    const t = totals(state.rounds);
    [0,1].forEach((i) => {
      $(`#overview-team${i}`).textContent = state.teams[i];
      $(`#total${i}`).textContent = t[i];
      $(`#th-team${i}`).textContent = state.teams[i];
      $(`#foot${i}`).textContent = t[i];
    });
    $("#round-table").innerHTML = state.rounds.length ? state.rounds.map((r, i) => `<tr data-round-index="${i}" tabindex="0"><td>${i+1}</td><td>${r.scores[0]}</td><td>${r.scores[1]}</td><td>${escapeHtml(r.label || "–")}</td></tr>`).join("") : '<tr><td colspan="4">Nog geen giftjes gespeeld.</td></tr>';
    $("#overview-next").textContent = state.finished ? "Naar einduitslag" : (state.rounds.length ? `Verder met gift ${roundNumber()}` : "Terug");
    bindHoldRows();
  }

  function renderFinal() {
    const t = totals(state.rounds);
    [0,1].forEach((i) => { $(`#final-team${i}`).textContent = state.teams[i]; $(`#final-total${i}`).textContent = t[i]; });
    const winner = t[0] === t[1] ? "Gelijkspel!" : `Gefeliciteerd! ${state.teams[t[0] > t[1] ? 0 : 1]} wint dit boompje!`;
    $("#winner-ribbon").textContent = winner;
  }

  function newGame() {
    if (state.rounds.length && !state.finished && !confirm("Het huidige boompje is nog niet klaar. Een nieuw boompje starten?")) return;
    state = cleanState(); saveState(); showScreen("setup");
  }

  function saveSetup() {
    state.roundCount = Number($("#round-count").value);
    state.rounds = []; state.finished = false; state.current = null; state.dealer = 3;
    saveState(); showScreen("deal"); requestWakeLock();
  }

  function selectSuit(suit) { state.current = { ...(state.current || { roem:[0,0] }), suit }; saveState(); renderDeal(); }
  function selectGoingPlayer(index) { state.current = { ...(state.current || { roem:[0,0] }), goingPlayer:index }; saveState(); updateGoingSelection(); }
  function startRound() { state.current.roem ||= [0,0]; saveState(); showScreen("play"); requestWakeLock(); }

  function addRoem(team, amount) {
    if (!state.current) return;
    state.current.roem[team] += amount;
    saveState(); renderPlay(); toast(`${state.teams[team]}: ${amount} roem toegevoegd`);
  }

  function openPoints(correction = null) {
    correctionIndex = correction;
    pointsValue = "";
    $("#points-display").textContent = "0";
    $("#points-error").textContent = "";
    $("#points-title").textContent = correction === null ? `Gift ${roundNumber()} – Punten invoeren` : `Gift ${correction + 1} corrigeren`;
    $("#points-dialog").showModal();
  }

  function handleKey(key) {
    if (key === "clear") pointsValue = "";
    else if (key === "back") pointsValue = pointsValue.slice(0,-1);
    else if (pointsValue.length < 3) pointsValue = (pointsValue + key).replace(/^0+(?=\d)/, "");
    $("#points-display").textContent = pointsValue || "0";
    $("#points-error").textContent = "";
  }

  function savePoints() {
    const value = Number(pointsValue || 0);
    if (!Number.isInteger(value) || value < 0 || value > 162) { $("#points-error").textContent = "Vul een getal van 0 t/m 162 in."; return; }
    if (correctionIndex !== null) {
      const old = state.rounds[correctionIndex];
      old.cardPoints = value;
      old.scores = calculateNormal(old.goingTeam, value, old.roem);
      old.type = "normal"; old.label = "Gecorrigeerd";
      saveState(); $("#points-dialog").close(); renderOverview(); toast("Correctie opgeslagen"); correctionIndex = null; return;
    }
    const goingTeam = teamForPlayer(state.current.goingPlayer);
    finishRound({ type:"normal", cardPoints:value, scores:calculateNormal(goingTeam, value, state.current.roem), label:"–" });
    $("#points-dialog").close();
  }

  function openSpecial(type, correction = null) {
    specialType = type; specialSelection = null; specialCorrectionIndex = correction;
    const cfg = {
      renounce:["⚠","Wie heeft verzaakt?"],
      wet:["💧","Wie is nat gegaan?"],
      pit:["🏆","Wie heeft een pit gehaald?"]
    }[type];
    $("#special-icon").textContent = cfg[0]; $("#special-title").textContent = cfg[1];
    const options = type === "renounce" ? state.players.map((x,i)=>[i,`${x} (${state.teams[teamForPlayer(i)]})`]) : state.teams.map((x,i)=>[i,x]);
    $("#special-options").innerHTML = options.map(([v,label])=>`<button type="button" data-special-value="${v}">${escapeHtml(label)}</button>`).join("");
    $("#special-preview").textContent = ""; $("#save-special").disabled = true; $("#special-dialog").showModal();
  }

  function chooseSpecial(value) {
    specialSelection = value;
    $$('[data-special-value]').forEach((el)=>el.classList.toggle("selected",Number(el.dataset.specialValue)===value));
    const roem = specialCorrectionIndex === null ? state.current.roem : state.rounds[specialCorrectionIndex].roem;
    const scores = calculateSpecial(specialType,value,roem);
    $("#special-preview").textContent = `${state.teams[0]} ${scores[0]} – ${scores[1]} ${state.teams[1]}`;
    $("#save-special").disabled = false;
  }

  function saveSpecial() {
    if (specialSelection === null) return;
    const roem = specialCorrectionIndex === null ? state.current.roem : state.rounds[specialCorrectionIndex].roem;
    const scores = calculateSpecial(specialType,specialSelection,roem);
    let label;
    if (specialType === "renounce") label = `${state.players[specialSelection]} verzaakt`;
    if (specialType === "wet") label = `${state.teams[specialSelection]} nat`;
    if (specialType === "pit") label = `${state.teams[specialSelection]} pit`;
    if (specialCorrectionIndex !== null) {
      Object.assign(state.rounds[specialCorrectionIndex], { type:specialType, scores, label });
      saveState(); $("#special-dialog").close(); renderOverview(); toast("Correctie opgeslagen"); specialCorrectionIndex = null; return;
    }
    finishRound({type:specialType,scores,label}); $("#special-dialog").close();
  }

  function finishRound(result) {
    const goingTeam = teamForPlayer(state.current.goingPlayer);
    state.rounds.push({
      ...result,
      dealer:state.dealer,
      goingPlayer:state.current.goingPlayer,
      goingTeam,
      suit:state.current.suit,
      roem:[...state.current.roem],
      createdAt:new Date().toISOString()
    });
    state.current = null;
    state.finished = state.rounds.length >= state.roundCount;
    state.dealer = nextDealer(state.dealer);
    saveState(); showIntermission();
  }

  function showIntermission() {
    const t=totals(state.rounds), last=state.rounds.length;
    $("#intermission-round").textContent=last;
    [0,1].forEach(i=>{ $(`#inter-team${i}`).textContent=state.teams[i]; $(`#inter-score${i}`).textContent=t[i]; });
    $("#intermission").hidden=false;
    clearTimeout(intermissionTimer);
    intermissionTimer=setTimeout(()=>{ $("#intermission").hidden=true; if(state.finished) showScreen("final"); else { overviewOrigin="play"; showScreen("overview"); } },3000);
  }

  function changeDealer() {
    const labels=state.players.map((x,i)=>`${i+1}: ${x}`).join("\n");
    const value=prompt(`Kies de dealer (1 t/m 4):\n${labels}`,String(state.dealer+1));
    if(value===null)return;
    const index=Number(value)-1;
    if(Number.isInteger(index)&&index>=0&&index<4){state.dealer=index;saveState();renderDeal();}
  }

  function editName(target) {
    nameTarget=target;
    const isTeam=target.startsWith("team"), index=Number(target.replace(/\D/g,""));
    $("#name-dialog-title").textContent=isTeam?"Teamnaam wijzigen":"Spelernaam wijzigen";
    $("#name-input").value=isTeam?state.teams[index]:state.players[index];
    $("#name-dialog").showModal(); setTimeout(()=>$("#name-input").select(),50);
  }

  function saveName() {
    const value=$("#name-input").value.trim(); if(!value)return;
    const index=Number(nameTarget.replace(/\D/g,""));
    if(nameTarget.startsWith("team"))state.teams[index]=value;else state.players[index]=value;
    saveState();renderSetup();
  }

  function bindHoldRows() {
    $$('[data-round-index]').forEach((row)=>{
      const start=()=>{ clearTimeout(holdTimer); holdTimer=setTimeout(()=>openCorrection(Number(row.dataset.roundIndex)),3000); };
      const stop=()=>clearTimeout(holdTimer);
      row.addEventListener("pointerdown",start); row.addEventListener("pointerup",stop); row.addEventListener("pointerleave",stop); row.addEventListener("pointercancel",stop);
      row.addEventListener("keydown",(e)=>{if(e.key==="Enter")openCorrection(Number(row.dataset.roundIndex));});
    });
  }

  function openCorrection(index) {
    const round=state.rounds[index];
    if(round.type!=="normal"){
      openSpecial(round.type,index);
      return;
    }
    openPoints(index);
  }

  function showMessage(title, html) { $("#message-title").textContent=title; $("#message-body").innerHTML=html; $("#message-dialog").showModal(); }
  function toast(message){const el=$("#toast");el.textContent=message;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),1800);}
  function escapeHtml(value){return String(value).replace(/[&<>'"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));}

  async function requestWakeLock(){
    if(!("wakeLock" in navigator)||document.visibilityState!=="visible")return;
    try{wakeLock=await navigator.wakeLock.request("screen");}catch{wakeLock=null;}
  }

  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&activeScreen!=="home")requestWakeLock();});

  document.addEventListener("click",(event)=>{
    const action=event.target.closest("[data-action]")?.dataset.action;
    if(action==="new-game")newGame();
    if(action==="continue-game"){ if(state.finished)showScreen("final");else if(state.current)showScreen("play");else if(state.rounds.length)showScreen("deal");else showScreen("setup"); }
    if(action==="home")showScreen("home");
    if(action==="setup")showScreen("setup");
    if(action==="save-setup")saveSetup();
    if(action==="start-round")startRound();
    if(action==="change-dealer")changeDealer();
    if(action==="enter-points"){if(event.target.closest(".points-button")?.dataset.longPressed){delete event.target.closest(".points-button").dataset.longPressed;}else openPoints();}
    if(action==="show-overview"){overviewOrigin=activeScreen;showScreen("overview");}
    if(action==="overview-back")showScreen(overviewOrigin==="final"?"final":"home");
    if(action==="overview-next"){if(state.finished)showScreen("final");else if(state.rounds.length)showScreen("deal");else showScreen("home");}
    if(action==="show-rules")showMessage("Korte spelregels","<ul><li>Een gift bevat samen 162 kaartpunten.</li><li>Registreer roem direct bij het juiste team.</li><li>Bij nat of verzaken krijgt de tegenpartij 162 plus alle roem.</li><li>Een pit is 162 + 100 plus alle roem.</li></ul>");
    if(action==="show-help")showMessage("Bediening","<p>Kort indrukken is invoeren. Houd in het puntenoverzicht een gift 3 seconden ingedrukt om deze te corrigeren. De app bewaart het boompje automatisch op dit apparaat.</p>");
    if(action==="show-info")showMessage("Klaverjas Scorekeeper","<p>Praktijktest V0.1. Werkt lokaal in de browser, zonder account of externe database.</p>");
    const edit=event.target.closest("[data-edit]")?.dataset.edit;if(edit)editName(edit);
    const suit=event.target.closest("[data-suit]")?.dataset.suit;if(suit)selectSuit(suit);
    const player=event.target.closest("[data-going-player]")?.dataset.goingPlayer;if(player!==undefined)selectGoingPlayer(Number(player));
    const special=event.target.closest("[data-special]")?.dataset.special;if(special)openSpecial(special);
    const specialValue=event.target.closest("[data-special-value]")?.dataset.specialValue;if(specialValue!==undefined)chooseSpecial(Number(specialValue));
    const roemButton=event.target.closest(".roem-buttons button");if(roemButton)addRoem(Number(roemButton.parentElement.dataset.team),Number(roemButton.textContent));
    const key=event.target.closest("#keypad button");if(key)handleKey(key.dataset.key||key.textContent.trim());
  });

  $("#save-name").addEventListener("click",saveName);
  $("#save-points").addEventListener("click",savePoints);
  $("#save-special").addEventListener("click",saveSpecial);
  $("#name-input").addEventListener("keydown",(e)=>{if(e.key==="Enter"){e.preventDefault();saveName();$("#name-dialog").close();}});
  const pointsButton=$(".points-button");
  const startPreviousCorrection=()=>{if(!state.rounds.length)return;clearTimeout(holdTimer);holdTimer=setTimeout(()=>{pointsButton.dataset.longPressed="true";openCorrection(state.rounds.length-1);},3000);};
  const stopPreviousCorrection=()=>clearTimeout(holdTimer);
  pointsButton.addEventListener("pointerdown",startPreviousCorrection);
  pointsButton.addEventListener("pointerup",stopPreviousCorrection);
  pointsButton.addEventListener("pointerleave",stopPreviousCorrection);
  pointsButton.addEventListener("pointercancel",stopPreviousCorrection);
  renderSetup();
  showScreen("home");
}
