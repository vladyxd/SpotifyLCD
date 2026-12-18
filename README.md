# SpotifyLCD

Spotify's own synced lyrics on an NZXT Kraken LCD, through NZXT CAM's **Web Integration**.

A small local Node server signs in to Spotify as the web player, using your browser's `sp_dc`
cookie. It holds the same live connection the web player uses, so Spotify pushes every play, pause,
seek and skip on any of your devices the moment it happens. It fetches the same lyrics the Spotify
app shows and passes everything to a page that CAM displays on the pump's screen. No npm packages
are needed.

> **Read this first.** This uses undocumented Spotify endpoints and goes against Spotify's terms of
> service. It is for personal use on your own account. It can stop working any time Spotify changes
> its web player. The `sp_dc` cookie is a full sign-in to your Spotify account: keep `.env` private
> and never commit or share it. Lyrics are only kept in memory while the server runs. Don't
> republish them.

## 1. Screen

Built and checked for the **Kraken Elite** (round 640×640 LCD). The page scales to whatever size
CAM gives it, so other round Kraken LCDs (Kraken Z, base Kraken) work too if CAM offers Web
Integration on them. To preview at the Elite's size in a browser, use `?size=640`.

## 2. Install and try the demo

Node 22.13 or newer is required.

```powershell
cd SpotifyLCD
npm run demo
```

Open <http://127.0.0.1:3200/?size=640> in a browser. You'll see a demo song with placeholder lines
inside a round preview. Stop it with Ctrl+C.

## 3. Connect your Spotify account

1. In Chrome or Edge, open <https://open.spotify.com> and sign in.
2. Press F12, go to **Application → Storage → Cookies → https://open.spotify.com**, and copy the
   value of **`sp_dc`**.
3. Copy `.env.example` to `.env` and paste the value after `SP_DC=`.
4. Don't click **Log out** in that browser afterwards. Logging out ends the session, and the
   cookie stops working with it.
5. Run `npm start` and play something on Spotify. <http://127.0.0.1:3200/api/state> shows what the
   server sees (no lyrics, no secrets).

## 4. Show it on the Kraken

1. In NZXT CAM, select your Kraken and open its LCD / display settings.
2. Choose **Web Integration** from the mode dropdown, edit the custom URL, and enter:
   `http://127.0.0.1:3200`
3. CAM adds `?kraken=1` itself, which switches the page to full-screen mode.

If Web Integration isn't in the dropdown for your cooler, update CAM. If it's still missing, your
model doesn't support it.

## 5. Start it with Windows

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1
```

This adds a shortcut to your Startup folder that runs the server hidden at sign-in. Output goes to
`logs\server.log`. To undo it, add `-Remove`. To stop a running server:
`powershell -File scripts\stop.ps1`.

## Tuning

| Setting                     | Where                 | Effect                                                    |
| --------------------------- | --------------------- | --------------------------------------------------------- |
| `LYRICS_OFFSET_MS`          | `.env`                | Shift every line; positive = later. Tune by ear           |
| `?offset=250`               | CAM URL               | Same, per URL, added on top                               |
| `?meta=0`                   | CAM URL               | Hide the small song title at the bottom                   |
| `?size=480`                 | browser preview only  | Preview size in px                                        |
| `--port=3210`               | command line          | Run a second copy on another port (beats `.env`)          |

Spotify sends a position with a timestamp whenever something changes, and the page counts forward
from it on its own clock. The server also re-reads the full state every 60 s in case a push is
missed. It doesn't use Spotify's public Web API: the web player's share of it is always rate
limited (HTTP 429).

## When it breaks

The LCD shows what's wrong:

- **Spotify sign-in expired:** get a fresh `sp_dc` (step 3) and restart.
- **Can't sign in to Spotify / Spotify refused sign-in:** the web player needs a rotating code
  (TOTP) to hand out a token. Its secret changes every so often. The server gets the current one
  from a community feed (`xyloflake/spot-secrets-go` on GitHub), caches it in
  `cache/totp-secret.json` and refetches when Spotify rejects it. If the feed is down or behind,
  wait, point `SECRETS_URLS` at another feed, or pin `TOTP_VERSION` and `TOTP_CIPHER` yourself.
- **No lyrics for this song:** Spotify has none for that track, the same as in the app.
- **Rate limited (HTTP 429) or connection dropped:** the server waits as long as Spotify asks and
  reconnects on its own. Meanwhile the LCD keeps counting from the last known position.

## Layout

```
src/server.js            HTTP + Server-Sent Events to the page (listens on 127.0.0.1 only)
src/spotify/token.js     sp_dc + TOTP -> web-player access token (cached, refreshed early)
src/spotify/secrets.js   TOTP secret feed, parsing and cache
src/spotify/totp.js      RFC 6238 TOTP, secret decoding
src/spotify/connect.js   live playback: dealer WebSocket + hidden Connect device, pushes
src/spotify/metadata.js  song name, artists, cover (web player's metadata endpoint)
src/spotify/lyrics.js    Spotify color-lyrics, in-memory cache
src/demo.js              offline demo source
public/                  the LCD page
```

`npm test` runs the unit tests (TOTP against the RFC 6238 vectors, secret, lyrics and playback-state parsing).
