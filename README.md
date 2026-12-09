# Token Desk

A phone app for the people who run a Solana token. It shows what is happening in the token's market and lets the team
act on it from their own wallet.

Open a token and you see every pool it trades in, which pools have drifted from the main price, what a $1K, $10K or
$50K trade would cost, which wallets are buying and selling, and how much of the volume comes from wallets trading back
and forth with themselves. From the same screen the team can sign in, buy back the token, burn it, or give up the mint
and freeze authority. Starred tokens are checked in the background, and the phone gets a notification when something
changes.

Token checkers read the same CoinGecko data to tell a buyer whether a coin looks safe. Token Desk uses it to show the
team what is moving their market and what a trade of a given size would do to it.

Made for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail/) (CoinGecko API x Superteam),
Seeker Mobile Apps track. It was built during the hackathon, after 1 December 2026, starting from the official Solana
Mobile template `expo-kit-wallet`. The first commit in this repository is the unmodified template.

- APK: _GitHub release link, added before submission_
- Demo video: _link, added before submission_
- API server: https://token-desk.tester80.workers.dev

Screenshots: _added after the on-device run_

## Keys and privacy

Token Desk never asks for a seed phrase or a private key, and there is no sign-up. It connects to your wallet (Phantom,
Solflare or the Seeker wallet) through Mobile Wallet Adapter. The wallet keeps the keys and shows you each transaction
before you approve it. Signing in as the team is a message signature: it costs nothing and sends nothing.

The server keeps the app's API keys (CoinGecko, plus an RPC key when one is set) because the hackathon rules say they
can't ship inside the APK. The server can't sign, send or hold anything. This is everything it receives:

| Request               | It receives                                   | What it does                                                                                     |
| --------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Open a token          | The token's address                           | Reads public market data from CoinGecko and Jupiter and builds the cards                         |
| Buy back              | Your public wallet address and the SOL amount | Asks Jupiter for an unsigned swap for that address and returns it. Only your wallet can sign it. |
| Solana reads (`/rpc`) | Public addresses and transaction ids          | Forwards read-only calls to a Solana node. Requests to send a transaction are refused.           |

It has no database, user accounts or analytics, and everything it sees is public on chain. The code is in
[`server/`](server/) if you want to read it or run your own copy.

## What the app shows

| Card                      | What the team sees                                                                                                                                                      | Source                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Overview                  | Price, market cap, money in pools, 24h volume, holders, share held by the top 10                                                                                        | CoinGecko token data                          |
| The token's switches      | Whether anyone can still mint more or freeze holders, and any Token-2022 extensions                                                                                     | Solana chain (`getAccountInfo`)               |
| Pools                     | Every pool with its liquidity and volume, and any active pool 1% or more off the main pool                                                                              | CoinGecko pools for the token                 |
| What a big trade costs    | Price impact of selling and buying $1K, $10K and $50K on the best route                                                                                                 | Jupiter quotes, compared with a $100 quote    |
| Who is buying and selling | Net flow, the biggest sellers (including those selling in slices) and the biggest buyers                                                                                | CoinGecko trades from the 3 busiest pools     |
| How real is the volume    | Wallets that bought and sold back to flat in one pool, bots trading both ways in one block, arbitrage between pools, and trades CoinGecko marks as anomalous            | The same trades                               |
| Team mode                 | Sign in as the team, buy back, burn, give up the mint or freeze authority                                                                                               | Mobile Wallet Adapter, on mainnet             |
| Alerts                    | A notification when money leaves the pools, a new pool opens, a pool drifts off price, the price moves 15% or more, or an authority changes hands, plus a daily summary | The same desk data, checked in the background |

The app calls the mint and freeze authority "switches", since that is easier to follow for someone who doesn't read
token programs.

How it reports what it found:

- Trade windows are shown as measured, for example "300 trades over 1 h". Quiet or very small pools are skipped with
  a reason, and anything the app could not read is listed under "Couldn't check" instead of being shown as fine.
- The volume card lists the wallets and amounts behind each finding. There is no overall score.
- Burn and giving up an authority only appear when the chain shows your wallet can do them. Both ask for confirmation,
  and the app reports success only once the transaction is confirmed.

## How the CoinGecko API is used

Apart from the depth table and the authority check, every number on the desk comes from CoinGecko's on-chain API:

| Endpoint                                       | Used for                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `/onchain/networks/solana/tokens/{mint}/info`  | Name, logo, holder count and top-10 share, and the creator CoinGecko records (`developer_address`), which team mode checks |
| `/onchain/networks/solana/tokens/{mint}`       | Price, market cap, total liquidity and 24h volume. The price also sizes the depth quotes.                                  |
| `/onchain/networks/solana/tokens/{mint}/pools` | Every pool of the token: liquidity, volume, buys and sells, and each pool's price for the gap check                        |
| `/onchain/networks/solana/pools/{pool}/trades` | Trades with the wallet behind each one (and `is_anomalous`), for the flow and volume cards                                 |

Three details affect whether the numbers are right. Tests for them are in `server/test/`.

- CoinGecko gives a pool's price, buys and sells for its base token. When the token you're looking at is the quote
  side (JUP in the `MET / JUP` pool), the server reads the quote price and swaps buys with sells.
- A busy pool returns its latest 300 trades, which can cover only a few minutes. The app shows each pool's actual
  window.
- Named top holders need the Analyst plan. On the Demo plan that line shows as "Couldn't check".

The CoinGecko key is a Cloudflare Worker secret. We searched the app's built JavaScript bundle for the key and for
`api.coingecko.com` and found neither.

Every screen that shows CoinGecko data has a "Data by CoinGecko API" link.

## How Solana Mobile is used

The app is the official `expo-kit-wallet` template from the Solana Mobile CLI: Expo, React Native, Solana Kit, and
Mobile Wallet Adapter through `@wallet-ui/react-native-kit`. Every signature happens in the user's wallet.

- Signing in as the team uses Sign In With Solana (`signIn`). If the wallet holds the mint or freeze authority, or
  CoinGecko lists it as the creator, the app says which.
- For a buyback, the server asks Jupiter for an unsigned SOL-to-token swap for the team's wallet. The phone signs and
  sends it with `signAndSendTransaction`, then waits for confirmation.
- Burn and giving up an authority use `burnChecked` and `setAuthority` with no new authority, for both classic SPL and
  Token-2022 tokens. They are sent with `sendTransactions` and confirmed on chain.
- Alerts run as an Android background task (`expo-background-task`) and post local notifications
  (`expo-notifications`). Tapping one opens that token.

The app uses mainnet by default, since that is where a token's market is. Devnet can be chosen in Settings. The
template's `.skr` domain and Seeker Genesis Token badge on the Wallet tab are still there.

Tested on an Android phone with Phantom: the desk, signing in, a mainnet buyback, a burn, and alerts.

## Architecture

```
Android app (Expo, official template)  ──>  Token Desk API (Cloudflare Worker, server/)
  Desk, team mode, alerts                      ├─ CoinGecko on-chain API (key: Worker secret)
  signing in the user's wallet (MWA)           ├─ Jupiter quotes and swap building
                                               └─ Solana RPC, read-only (/rpc)
```

- `server/src/engine.ts`: pure functions for pools, price gaps, wallet flow, volume evidence and depth.
- `server/src/index.ts`: `/api/desk`, `/api/flow`, `/api/depth`, `/api/buyback` and the read-only `/rpc` proxy.
- `src/features/desk/`: the desk, team mode and alerts in the app.

The phone sends its Solana reads through `/rpc` because some phone networks can't resolve public RPC hosts, which
happened during testing. Routing through the server also keeps an RPC key, if one is set, off the phone.

## Run it

You need Node 22, an Android phone or emulator with a Mobile Wallet Adapter wallet such as Phantom or Solflare, and an
Expo account for the cloud build.

### Server

```bash
cd server
npm install
cp .dev.vars.example .dev.vars   # put your CoinGecko key in it
npm test                          # engine tests
npm run dev                       # http://127.0.0.1:8787
# deploy: npx wrangler deploy && npx wrangler secret put CG_API_KEY
```

### App

```bash
npm install
cp .env.example .env              # EXPO_PUBLIC_API_URL = your server
npx eas-cli build -p android --profile development   # dev client APK, install on the phone
npm run dev                       # Metro; the phone must be on the same Wi-Fi
```

The standalone APK that judges install comes from `npx eas-cli build -p android --profile preview`.

## License

Apache-2.0, same as the template.
