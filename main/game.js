    <script type="module">
      import { Game } from "https://esm.sh/js-chess-engine@2.4.6?bundle";

      const game = new Game();
      const boardEl = document.getElementById("board");
      const statusEl = document.getElementById("status");
      const botSelect = document.getElementById("bot");
      let bots = [
        { name: "Default", level: 3, randomness: 0 },
      ];
      let selectedBot = bots[0];

      async function loadBots() {
        try {
          const response = await fetch("./bots.json");
          if (!response.ok) throw new Error(`Could not load bots.json: ${response.status}`);
          const loadedBots = await response.json();
          if (!Array.isArray(loadedBots) || loadedBots.length === 0) {
            throw new Error("bots.json must contain a non-empty array");
          }
          bots = loadedBots;
          selectedBot = bots[0];
          botSelect.replaceChildren();
          bots.forEach((bot, index) => {
            const option = document.createElement("option");
            option.value = String(index);
            option.textContent = bot.name || `Bot ${index + 1}`;
            botSelect.appendChild(option);
          });
        } catch (error) {
          botSelect.replaceChildren();
          bots.forEach((bot, index) => {
            const option = document.createElement("option");
            option.value = String(index);
            option.textContent = bot.name;
            botSelect.appendChild(option);
          });
          console.error(error);
        }
      }

      botSelect.addEventListener("change", () => {
        selectedBot = bots[Number(botSelect.value)] ?? bots[0];
      });

      const PIECE_IMAGES = {
        K: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_klt45.svg",
        Q: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_qlt45.svg",
        R: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_rlt45.svg",
        B: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_blt45.svg",
        N: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_nlt45.svg",
        P: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_plt45.svg",
        k: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_kdt45.svg",
        q: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_qdt45.svg",
        r: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_rdt45.svg",
        b: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_bdt45.svg",
        n: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_ndt45.svg",
        p: "https://commons.wikimedia.org/wiki/Special:Redirect/file/Chess_pdt45.svg",
      };

      let selectedSquare = null;
      let validTargets = [];

      function render() {
        const state = game.exportJson();
        boardEl.innerHTML = "";

        const files = ["A", "B", "C", "D", "E", "F", "G", "H"];
        const ranks = ["8", "7", "6", "5", "4", "3", "2", "1"];

        ranks.forEach((rank, rIdx) => {
          files.forEach((file, fIdx) => {
            const square = `${file}${rank}`;
            const cell = document.createElement("div");

            const isDark = (rIdx + fIdx) % 2 === 1;
            cell.style.cssText = `
          width: 50px; height: 50px; display: flex; align-items: center;
          justify-content: center; font-size: 32px; cursor: pointer;
          background: ${isDark ? "#769656" : "#eeeed2"};
        `;

            if (square === selectedSquare) cell.style.background = "#f6f669";
            if (validTargets.includes(square))
              cell.style.boxShadow = "inset 0 0 0 4px rgba(0,0,0,0.35)";

            const piece = state.pieces[square];
            if (piece) {
              const image = document.createElement("img");
              image.src = PIECE_IMAGES[piece];
              image.alt = piece;
              image.draggable = false;
              image.style.width = "42px";
              image.style.height = "42px";
              image.style.pointerEvents = "none";
              cell.appendChild(image);
            }

            cell.onclick = () => handleSquareClick(square, state);
            boardEl.appendChild(cell);
          });
        });

        if (state.checkMate) statusEl.textContent = "Checkmate!";
        else if (state.isFinished) statusEl.textContent = "Game Over (Draw)";
        else
          statusEl.textContent = `${state.turn.toUpperCase()}'s Turn ${state.check ? "(Check!)" : ""}`;
      }

      function handleSquareClick(square, state) {
        if (state.isFinished || state.turn !== "white") return;

        if (selectedSquare && validTargets.includes(square)) {
          game.move(selectedSquare, square);
          selectedSquare = null;
          validTargets = [];
          render();

          if (!game.exportJson().isFinished) {
            statusEl.textContent = "AI is thinking...";
            setTimeout(() => {
              game.ai(selectedBot);
              render();
            }, 50);
          }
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

      render();
      loadBots();
    </script>