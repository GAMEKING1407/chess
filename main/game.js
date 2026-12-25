import { Game } from "https://esm.sh/js-chess-engine@2.4.6?bundle";

const boardEl = document.getElementById("board");
const statusEl = document.getElementById("status");
const botPicker = document.getElementById("bot-picker");
const botOptions = document.getElementById("bot-options");
const selectedBotImage = document.getElementById("selected-bot-image");
const selectedBotName = document.getElementById("selected-bot-name");
const selectedBotElo = document.getElementById("selected-bot-elo");
const pieceSkinSelect = document.getElementById("piece-skin");
const skinMessageEl = document.getElementById("skin-message");
const accountSectionEl = document.getElementById("account");
const accountStatusEl = document.getElementById("account-status");
const accountMessageEl = document.getElementById("account-message");
const profileSummaryEl = document.getElementById("profile-summary");
const selectionHintEl = document.getElementById("selection-hint");

const PIECE_NAMES = {
  K: "white king", Q: "white queen", R: "white rook", B: "white bishop", N: "white knight", P: "white pawn",
  k: "black king", q: "black queen", r: "black rook", b: "black bishop", n: "black knight", p: "black pawn",
};
const PIECE_SYMBOLS = new Set(["♔", "♕", "♖", "♗", "♘", "♙", "♚", "♛", "♜", "♝", "♞", "♟"]);

let bots = [{ name: "Easy", elo: 600, image: "./bot-easy.svg" }];
let selectedBot = bots[0];
let pieceSkins = [];
let selectedPieceSkin = null;
let currentUser = null;
let game = new Game();
let selectedSquare = null;
let validTargets = [];
let draggedSquare = null;
let gameStarted = false;
let gameFinished = false;
let resultRecorded = false;
let gameSession = 0;

function setAccountMessage(message, kind = "success") {
  accountMessageEl.textContent = message;
  accountMessageEl.dataset.kind = kind;
}

function setStatus(message, kind = "") {
  statusEl.textContent = message;
  statusEl.dataset.kind = kind;
}

async function api(path, options = {}) {
  const headers = { ...options.headers };
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { ...options, headers, credentials: "same-origin" });
  if (response.status === 204) return null;

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an invalid response.");
  }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}

function renderAuthState() {
  accountSectionEl.hidden = Boolean(currentUser);
  accountStatusEl.hidden = !currentUser;
  document.getElementById("logged-in-name").textContent = currentUser
    ? `Signed in as ${currentUser.username}`
    : "";
  document.getElementById("logout").disabled = gameStarted && !gameFinished;
}

function renderStats() {
  document.getElementById("wins").textContent = currentUser ? String(currentUser.wins) : "—";
  document.getElementById("draws").textContent = currentUser ? String(currentUser.draws) : "—";
  document.getElementById("losses").textContent = currentUser ? String(currentUser.losses) : "—";
  profileSummaryEl.textContent = currentUser
    ? `${currentUser.username} · ${currentUser.games} ${currentUser.games === 1 ? "game" : "games"} played`
    : "Log in or create an account to see your stats.";
}

async function loadBots() {
  try {
    const response = await fetch("./bots.json");
    if (!response.ok) throw new Error(`Could not load bots.json: ${response.status}`);
    const loadedBots = await response.json();
    if (
      !Array.isArray(loadedBots) ||
      loadedBots.length === 0 ||
      loadedBots.some((bot) =>
        !bot ||
        typeof bot.name !== "string" ||
        !Number.isInteger(bot.elo) ||
        bot.elo < 100 ||
        bot.elo > 3000 ||
        typeof bot.image !== "string"
      )
    ) {
      throw new Error("bots.json must contain opponents with a name, image, and ELO from 100 to 3000.");
    }
    bots = loadedBots;
    selectedBot = bots[0];
  } catch (error) {
    console.error(error);
    setAccountMessage(`Opponent list could not be loaded: ${error.message}`, "error");
  }

  renderBotOptions();
}

function renderBotOptions() {
  selectedBotImage.src = selectedBot.image;
  selectedBotImage.hidden = false;
  selectedBotName.textContent = selectedBot.name;
  selectedBotElo.textContent = `${selectedBot.elo} ELO`;
  botOptions.replaceChildren();

  bots.forEach((bot, index) => {
    const option = document.createElement("button");
    const image = document.createElement("img");
    const label = document.createElement("span");
    const name = document.createElement("span");
    const elo = document.createElement("span");
    option.type = "button";
    option.setAttribute("aria-label", `${bot.name}, ${bot.elo} ELO`);
    option.setAttribute("aria-pressed", String(bot === selectedBot));
    option.dataset.botIndex = String(index);
    image.src = bot.image;
    image.alt = "";
    label.className = "bot-label";
    name.textContent = bot.name;
    elo.textContent = `${bot.elo} ELO`;
    label.append(name, elo);
    option.append(image, label);
    botOptions.appendChild(option);
  });
}

function validatePieceSkins(skins) {
  const pieceKeys = Object.keys(PIECE_NAMES);
  const skinIds = new Set();
  return Array.isArray(skins) &&
    skins.length > 0 &&
    skins.every((skin) => {
      if (
        !skin ||
        typeof skin.id !== "string" ||
        !/^[a-z0-9-]+$/.test(skin.id) ||
        skinIds.has(skin.id) ||
        typeof skin.name !== "string" ||
        !["images", "symbols"].includes(skin.type) ||
        !skin.pieces ||
        typeof skin.pieces !== "object"
      ) {
        return false;
      }
      skinIds.add(skin.id);
      return pieceKeys.every((piece) => {
        const value = skin.pieces[piece];
        return skin.type === "images"
          ? typeof value === "string" && /^(https:\/\/|\.\/|\/)/.test(value)
          : PIECE_SYMBOLS.has(value);
      });
    });
}

function renderPieceSkinOptions() {
  pieceSkinSelect.replaceChildren();
  pieceSkins.forEach((skin) => {
    const option = document.createElement("option");
    option.value = skin.id;
    option.textContent = skin.name;
    pieceSkinSelect.appendChild(option);
  });
  pieceSkinSelect.value = selectedPieceSkin.id;
  pieceSkinSelect.disabled = false;
}

async function loadPieceSkins() {
  try {
    const response = await fetch("./piece-skins.json");
    if (!response.ok) throw new Error(`Could not load piece-skins.json: ${response.status}`);
    const loadedSkins = await response.json();
    if (!validatePieceSkins(loadedSkins)) {
      throw new Error("piece-skins.json contains an invalid piece style.");
    }
    pieceSkins = loadedSkins;

    let savedSkinId = null;
    try {
      savedSkinId = window.localStorage.getItem("chess-piece-skin");
    } catch (error) {
      console.error(error);
      skinMessageEl.textContent = "Piece style loaded, but the saved choice could not be read.";
    }
    selectedPieceSkin =
      pieceSkins.find((skin) => skin.id === savedSkinId) ??
      pieceSkins.find((skin) => skin.id === "traditional") ??
      pieceSkins[0];
    renderPieceSkinOptions();
    render();
  } catch (error) {
    console.error(error);
    skinMessageEl.textContent = `Piece styles could not be loaded: ${error.message}`;
    setStatus("The chess pieces could not be loaded.", "error");
  }
}

function createSymbolImage(symbol, piece, alt) {
  const isWhite = piece === piece.toUpperCase();
  const fill = isWhite ? "#fff" : "#222";
  const stroke = isWhite ? "#222" : "#fff";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="52" text-anchor="middle" dominant-baseline="middle" font-family="Segoe UI Symbol, DejaVu Sans, sans-serif" font-size="72" fill="${fill}" stroke="${stroke}" stroke-width="2">${symbol}</text></svg>`;
  const image = document.createElement("img");
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  image.alt = alt;
  image.draggable = false;
  return image;
}

function getBotAiSettings(bot) {
  const strength = Math.max(0, Math.min(1, (bot.elo - 600) / 1600));
  return {
    level: 1 + Math.round(strength * 4),
    randomness: Math.round((1 - strength) * 100),
  };
}

async function recordResult(result) {
  try {
    const response = await api("/api/results", {
      method: "POST",
      body: JSON.stringify({ result }),
    });
    currentUser = response.user;
    renderAuthState();
    renderStats();
    setAccountMessage("Game result saved to your account.");
  } catch (error) {
    setAccountMessage(`Game finished, but its result could not be saved: ${error.message}`, "error");
  }
}

function finishGame(state) {
  if (!state.isFinished || resultRecorded) return;

  gameFinished = true;
  resultRecorded = true;
  let resultMessage;
  let result;

  if (state.checkMate) {
    const whiteWon = state.turn === "black";
    resultMessage = whiteWon ? "Checkmate — you win!" : "Checkmate — the opponent wins.";
    result = whiteWon ? "win" : "loss";
  } else {
    resultMessage = "Game drawn.";
    result = "draw";
  }
  setStatus(resultMessage, result === "win" ? "success" : "");
  renderAuthState();

  if (currentUser) void recordResult(result);
}

function render() {
  if (!selectedPieceSkin) return;

  const state = game.exportJson();
  boardEl.replaceChildren();

  const files = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const ranks = ["8", "7", "6", "5", "4", "3", "2", "1"];

  ranks.forEach((rank, rankIndex) => {
    const row = document.createElement("tr");
    files.forEach((file, fileIndex) => {
      const square = `${file}${rank}`;
      const piece = state.pieces[square];
      const tableCell = document.createElement("td");
      const button = document.createElement("button");
      const isSelected = square === selectedSquare;
      const isTarget = validTargets.includes(square);
      button.type = "button";
      button.classList.add((rankIndex + fileIndex) % 2 === 0 ? "light-square" : "dark-square");
      button.draggable = Boolean(piece && piece === piece.toUpperCase() && currentUser && state.turn === "white");
      if (piece) {
        const image = selectedPieceSkin.type === "images"
          ? document.createElement("img")
          : createSymbolImage(selectedPieceSkin.pieces[piece], piece, PIECE_NAMES[piece]);
        if (selectedPieceSkin.type === "images") {
          image.src = selectedPieceSkin.pieces[piece];
          image.alt = PIECE_NAMES[piece];
          image.draggable = false;
          if (selectedPieceSkin.id === "wooden") image.classList.add("wooden-piece");
        }
        button.appendChild(image);
        if (isTarget) button.append(" *");
      } else {
        button.textContent = isTarget ? "*" : "";
      }
      button.setAttribute("aria-label", `${square}${piece ? `, ${PIECE_NAMES[piece]}` : ""}${isTarget ? ", legal move" : ""}`);
      button.setAttribute("aria-pressed", String(isSelected));
      button.addEventListener("click", () => handleSquareClick(square, state));
      button.addEventListener("dragstart", (event) => {
        if (!button.draggable) {
          event.preventDefault();
          return;
        }
        draggedSquare = square;
        event.dataTransfer.setData("text/plain", square);
        event.dataTransfer.effectAllowed = "move";
        selectionHintEl.textContent = `Dragging ${square}. Drop it on a legal destination.`;
      });
      button.addEventListener("dragend", () => {
        draggedSquare = null;
      });
      button.addEventListener("dragover", (event) => {
        const from = event.dataTransfer.getData("text/plain") || draggedSquare;
        if (from && (game.moves(from)[from] ?? []).includes(square)) event.preventDefault();
      });
      button.addEventListener("drop", (event) => {
        event.preventDefault();
        const from = event.dataTransfer.getData("text/plain") || draggedSquare;
        if (from && (game.moves(from)[from] ?? []).includes(square)) playMove(from, square);
      });
      tableCell.appendChild(button);
      row.appendChild(tableCell);
    });
    boardEl.appendChild(row);
  });

  selectionHintEl.textContent = selectedSquare
    ? `Selected ${selectedSquare}. Legal moves: ${validTargets.length ? validTargets.join(", ") : "none"}.`
    : currentUser
      ? "Click a piece and choose a marked move, or drag it to its destination."
      : "Log in or create an account to play.";

  if (state.checkMate || state.isFinished) {
    finishGame(state);
  } else {
    setStatus(`${state.turn === "white" ? "Your" : "Opponent's"} turn${state.check ? " · Check!" : ""}`);
  }
}

function playMove(from, to) {
  game.move(from, to);
  selectedSquare = null;
  validTargets = [];
  gameStarted = true;
  renderAuthState();
  render();

  if (!game.exportJson().isFinished) {
    setStatus("Opponent is thinking…");
    const currentSession = gameSession;
    window.setTimeout(() => {
      if (currentSession !== gameSession || game.exportJson().isFinished) return;
      try {
        game.ai(getBotAiSettings(selectedBot));
        render();
      } catch (error) {
        setStatus(`The opponent could not make a move: ${error.message}. Start a new game to try again.`, "error");
      }
    }, 50);
  }
}

function handleSquareClick(square, state) {
  if (state.isFinished || state.turn !== "white") return;
  if (!currentUser) {
    setAccountMessage("Log in or create an account before starting a game.", "error");
    return;
  }

  if (selectedSquare && validTargets.includes(square)) {
    playMove(selectedSquare, square);
    return;
  }

  const clickedPiece = state.pieces[square];
  if (clickedPiece && clickedPiece === clickedPiece.toUpperCase()) {
    selectedSquare = square;
    validTargets = game.moves(square)[square] ?? [];
  } else {
    selectedSquare = null;
    validTargets = [];
  }
  render();
}

function startNewGame() {
  gameSession += 1;
  game = new Game();
  selectedSquare = null;
  validTargets = [];
  gameStarted = false;
  gameFinished = false;
  resultRecorded = false;
  setAccountMessage("");
  renderAuthState();
  render();
}

async function submitAuth(event, endpoint) {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  setAccountMessage("");

  try {
    const values = Object.fromEntries(new FormData(form));
    const response = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(values),
    });
    currentUser = response.user;
    form.reset();
    renderAuthState();
    renderStats();
    startNewGame();
    setAccountMessage(endpoint === "/api/register" ? "Account created. You're ready to play!" : "You're signed in. Good luck!");
  } catch (error) {
    setAccountMessage(error.message, "error");
  } finally {
    submitButton.disabled = false;
  }
}

document.getElementById("login-form").addEventListener("submit", (event) => {
  void submitAuth(event, "/api/login");
});
document.getElementById("register-form").addEventListener("submit", (event) => {
  void submitAuth(event, "/api/register");
});
document.getElementById("logout").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
    currentUser = null;
    renderAuthState();
    renderStats();
    startNewGame();
    setAccountMessage("You have been logged out.");
  } catch (error) {
    setAccountMessage(`Could not log out: ${error.message}`, "error");
  }
});
botOptions.addEventListener("click", (event) => {
  const option = event.target.closest("button[data-bot-index]");
  if (!option) return;
  selectedBot = bots[Number(option.dataset.botIndex)] ?? bots[0];
  renderBotOptions();
  botPicker.open = false;
});
document.getElementById("new-game").addEventListener("click", startNewGame);
pieceSkinSelect.addEventListener("change", () => {
  selectedPieceSkin = pieceSkins.find((skin) => skin.id === pieceSkinSelect.value) ?? selectedPieceSkin;
  render();
  try {
    window.localStorage.setItem("chess-piece-skin", selectedPieceSkin.id);
    skinMessageEl.textContent = "";
  } catch (error) {
    console.error(error);
    skinMessageEl.textContent = "Piece style changed, but the choice could not be saved.";
  }
});

renderAuthState();
renderStats();
loadBots();
loadPieceSkins();
api("/api/me")
  .then((response) => {
    currentUser = response.user;
    renderAuthState();
    renderStats();
  })
  .catch((error) => {
    setAccountMessage(`Could not connect to the chess backend: ${error.message}`, "error");
  });
