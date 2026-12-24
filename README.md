# Chess

## Run locally

Requires Node.js 24 or newer. From the project folder, run:

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The server uses Node's built-in SQLite support and creates `data/chess.sqlite` the first time it starts. Set `PORT` or `DB_PATH` to change the listening port or database file.

Accounts are registered and authenticated by the server. Passwords are stored as salted scrypt hashes, and the HTTP-only session cookie keeps you signed in for 30 days. Wins, draws, and losses are stored in the local SQLite database. The default server binding is loopback-only; this setup is intended for local play, not public internet hosting.

Opponent names, ELO ratings, and portrait paths are configured in `main/bots.json`. The ELO rating adjusts the engine's search level and move variety; it is an approximate in-game difficulty, not a certified rating.
