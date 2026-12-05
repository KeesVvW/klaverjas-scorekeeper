"use strict";

// Permanent register. Keep retired rows and their keys; allocate new numbers above the highest number.
// Screen, popup and overlay variants only get separate numbers when their purpose or controls differ.
const SCREEN_REGISTER = Object.freeze([
  { number: "001", key: "home", name: "Startscherm", route: "App openen of Terug vanaf het deelscherm", status: "in gebruik", step: "01" },
  { number: "002", key: "setup", name: "Nieuw boompje", route: "Start → Nieuw Boompje", status: "in gebruik", step: "02" },
  { number: "003", key: "deal", name: "Delen en kiezen", route: "Instellen → Starten, of na akkoord op een gift", status: "in gebruik", step: "03" },
  { number: "004", key: "play", name: "Spelen · Duoscherm", route: "Delen → troef en speler kiezen → Start gift", status: "in gebruik", step: "04" },
  { number: "005", key: "review", name: "Score akkoord?", route: "Puntentelling → Gereed, of automatisch na de PIT- of Verzaakt-melding", status: "in gebruik", step: "06" },
  { number: "006", key: "overview", name: "Puntenoverzicht", route: "Start of einduitslag → Puntenoverzicht", status: "in gebruik" },
  { number: "007", key: "final", name: "Einduitslag", route: "Laatste gift of puntendoel → JA", status: "in gebruik" },
  { number: "008", key: "names", name: "Namen wijzigen", route: "Delen, Gift wijzigen of Correctiescherm → Namen wijzigen", status: "in gebruik" },
  { number: "009", key: "deal-edit", name: "Delen corrigeren", route: "Spelen of oude gift corrigeren → Gift wijzigen", status: "in gebruik" },
  { number: "010", key: "play-edit", name: "Opgeslagen gift corrigeren", route: "Puntenoverzicht → giftnummer met potlood", status: "in gebruik" },
  { number: "011", key: "keypad", name: "Kaartpunten invoeren", route: "Spelen of corrigeren → Puntentelling", status: "in gebruik", step: "05" },
  { number: "012", key: "keypad-error", name: "Kaartpunten ongeldig", route: "Kaartpunten → Gereed bij leeg veld of buiten 0–162", status: "in gebruik" },
  { number: "013", key: "player-name", name: "Spelersnaam wijzigen", route: "Opstelling of Namen wijzigen → potlood bij speler", status: "in gebruik" },
  { number: "014", key: "team-name", name: "Teamnaam wijzigen", route: "Opstelling of Namen wijzigen → potlood bij team", status: "in gebruik" },
  { number: "015", key: "offender", name: "Wie heeft verzaakt?", route: "Spelen of corrigeren → Verzaakt", status: "in gebruik" },
  { number: "016", key: "roem-edit", name: "Roem corrigeren", route: "Spelen of corrigeren → Roem corrigeren", status: "in gebruik" },
  { number: "017", key: "rules", name: "Korte spelregels", route: "Start → Spelregels", status: "in gebruik" },
  { number: "018", key: "help", name: "Hulp", route: "Start → ?", status: "in gebruik" },
  { number: "019", key: "info", name: "Informatie en instellingen", route: "Startscherm → i", status: "in gebruik" },
  { number: "020", key: "roem", name: "Roemmelding", route: "Spelen of corrigeren → roempunten toevoegen", status: "in gebruik", branch: "A" },
  { number: "021", key: "pit", name: "PIT-melding", route: "Spelen of corrigeren → PIT bij een team", status: "in gebruik", branch: "B" },
  { number: "022", key: "renounce", name: "Verzaakt-melding", route: "Verzaakt → speler kiezen → Bevestigen", status: "in gebruik", branch: "C" },
  { number: "023", key: "stand", name: "Tussenstand", route: "Delen of spelen → Tussenstand", status: "in gebruik", branch: "D" },
  { number: "024", key: "new-game-confirm", name: "Nieuw boompje bevestigen", route: "Start → Nieuw Boompje terwijl een boompje actief is", status: "in gebruik" },
  { number: "025", key: "storage-warning", name: "Lokaal opslaan niet beschikbaar", route: "Opslaan mislukt → bevestigde stand en screenshotinstructie → Sluiten", status: "in gebruik" },
  { number: "026", key: "duration-options", name: "Spelduur kiezen", route: "Nieuw boompje → Spelduur", status: "in gebruik" },
  { number: "027", key: "dealer-options", name: "Deler kiezen", route: "Delen → Deler", status: "in gebruik" },
  { number: "028", key: "history", name: "Uitgebreide historie", route: "Vroeger via Puntenoverzicht → Uitgebreide historie", status: "vervallen" },
  { number: "029", key: "share", name: "Uitslag delen", route: "Nog niet bepaald", status: "gepland" },
  { number: "030", key: "native-confirm", name: "Browserbevestiging nieuw boompje", route: "Vroeger via Nieuw Boompje tijdens een actief boompje", status: "vervallen" },
  { number: "031", key: "archive", name: "Opgeslagen boompjes", route: "Startscherm → i → Opgeslagen boompjes", status: "in gebruik" },
  { number: "032", key: "archived-overview", name: "Puntenoverzicht van een opgeslagen boompje", route: "Opgeslagen boompjes → een boompje openen", status: "in gebruik" },
  { number: "033", key: "finished-confirm", name: "Uitslag bewaren bevestigen", route: "Afgerond puntenoverzicht → Volgend boompje, of Start → Nieuw Boompje na afloop", status: "in gebruik" },
  { number: "034", key: "archive-unavailable", name: "Boompjesarchief niet beschikbaar", route: "Opgeslagen boompjes openen terwijl het archief niet leesbaar is", status: "in gebruik" },
  { number: "035", key: "complete-print", name: "Afdrukweergave compleet overzicht", route: "Puntenoverzicht of opgeslagen boompje → Compleet overzicht → Overzicht afdrukken / PDF", status: "in gebruik" },
  { number: "036", key: "promotion", name: "App delen en steunen", route: "Startscherm → i, of Puntenoverzicht → App delen en steunen", status: "in gebruik" },
].map(Object.freeze));

if (typeof module !== "undefined") module.exports = SCREEN_REGISTER;
