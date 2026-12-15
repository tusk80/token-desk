# Token Desk

Token Desk is a phone app for the team behind a small Solana token. Holders of a small token can't tell whether the
team can dump its tokens, print more or freeze wallets. With Token Desk the team acts from its own wallet and puts that
power behind a public countdown that every holder can see.

- **Act from the team's wallet:** buy back the token, burn it, or give up the mint or freeze authority (the app calls
  these "switches", which is easier to follow for someone who doesn't read token programs).
- **Show holders:** lock team tokens and the switches in a Squads vault. After that they move only with enough team
  approvals, each from a member's own phone, and after a public notice. Every holder's desk shows the move with a
  countdown, and holders who starred the token get a notification. The token's other locks and its top holders are
  there too.
- **See the market:** a price and volume chart, its top 20 pools, which pools have drifted from the main price, what a
  $1K to $50K trade would cost, who is buying and selling, and how much of the volume is real. Built on CoinGecko's
  on-chain data, which also finds the team's wallets (the creator CoinGecko records), prices each proposed vault move
  against the market, and tags the team and its vault among the top holders.

Starred tokens are checked in the background, and the phone gets a notification when something changes. Holders can
open any token and see the same desk the team sees.

Made for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail/) (CoinGecko API x Superteam),
Seeker Mobile Apps track. It was built during the hackathon, after 1 December 2026, starting from the official Solana
Mobile template `expo-kit-wallet`. The first commit in this repository is the unmodified template.

- APK: [token-desk-1.0.2.apk](https://github.com/tusk80/token-desk/releases/download/v1.0.2/token-desk-1.0.2.apk)
  from the [v1.0.2 release](https://github.com/tusk80/token-desk/releases/tag/v1.0.2), which also says how to try it
  (or see [Try a vault with test tokens](#try-a-vault-with-test-tokens))
- Demo video: [Token Desk on X](https://x.com/farukonstrike/status/2132922890181853225) (1:42, the wallet flow on an emulator with Fake Wallet)
- API server: https://token-desk.tester80.workers.dev (mainnet) and https://token-desk-devnet.tester80.workers.dev
  (devnet, for trying vaults with free test tokens)

<p>
  <img src="docs/screenshots/1-team.png" width="200" alt="Signed in as the team: it holds both switches, and Burn and Give up sit in the action bar" />
  <img src="docs/screenshots/2-lock.png" width="200" alt="The lock form: 40% of the supply, both switches ticked, a 1-minute test notice" />
  <img src="docs/screenshots/3-team-vault.png" width="200" alt="The team vault as holders see it on the Overview tab: 40% locked with both switches, and a proposed 5% move waiting out its notice" />
  <img src="docs/screenshots/4-desk.png" width="200" alt="BONK's desk: market cap, money in pools, holders, and the main pool's 7-day price chart" />
</p>

Taken from the release APK on an emulator with Fake Wallet: signed in as the team with its actions in the bottom bar,
the lock form, and the vault as holders see it with a move waiting out its notice (all on devnet), then BONK's desk
with its price chart (mainnet).

## Keys and privacy

Token Desk never asks for a seed phrase or a private key, and there is no sign-up. It connects to your wallet (such as Phantom,
Solflare or the Seeker wallet) through Mobile Wallet Adapter. The wallet keeps the keys and shows you each transaction
before you approve it. Signing in as the team is a message signature: it costs nothing and sends nothing.

The server keeps the app's API keys (CoinGecko, a Solana RPC key, and optionally a Jupiter key) because the hackathon rules say they can't ship
inside the APK. It can't sign for you, send anything from your wallet, or hold your funds. There are two copies:
the mainnet server holds no Solana key at all, and the devnet copy holds one throwaway devnet key that pays for free
test tokens (devnet tokens and SOL have no value). This is everything they receive:

| Request                    | It receives                                                      | What it does                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open a token               | The token's address                                              | Reads public data from CoinGecko, Jupiter and Solana and builds the cards                                                                         |
| Read the vault             | The token's address, and your public wallet address if signed in | Finds the token's team vaults and reads their proposals from Solana                                                                               |
| Lock, propose, vote or run | Public wallet addresses, amounts, and the vault's rules          | Builds the unsigned Squads transaction and returns it. Only your wallet can sign it.                                                              |
| Buy back                   | Your public wallet address and the SOL amount                    | Asks Jupiter for an unsigned swap for that address and returns it. Only your wallet can sign it.                                                  |
| Solana reads (`/rpc`)      | Public addresses and transaction ids                             | Forwards read-only calls to a Solana node. Requests to send a transaction are refused.                                                            |
| Make a test token (devnet) | Your public wallet address                                       | Makes a test token whose supply and switches are yours, and tops your wallet up to 0.02 devnet SOL for fees. Devnet only, 10 an hour per network. |

It has no database, user accounts or analytics, and everything it sees is public on chain. Its logs strip API keys and
RPC URLs before writing anything (tested in `server/test/secrets.test.ts`). The code is in [`server/`](server/) if you
want to read it or run your own copy.

## What the app shows

| Card                      | What you see                                                                                                                                                                                                                                                                   | Source                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Overview                  | Price, market cap (FDV when CoinGecko has no market cap), money in the top 20 pools, 24h volume, holders, share held by the top 10                                                                                                                                             | CoinGecko token info and pools                |
| Price                     | The main pool's price and volume over 24 hours, 7 days or 30 days, with the change, high and low                                                                                                                                                                               | CoinGecko pool OHLCV                          |
| Team vault                | The vault, its rules, open proposals with countdowns and price impact, and recent ones that ran or were stopped                                                                                                                                                                | Squads accounts on Solana, Jupiter quotes     |
| Locks                     | Tokens held back on Streamflow and Jupiter Lock: how much, until when, and whether the maker can take them back early                                                                                                                                                          | Lock accounts on Solana                       |
| Top holders               | The 10 largest holders with CoinGecko's labels, the team's wallets and vault tagged, and how much the known team wallets among the top 20 hold outside a vault                                                                                                                 | CoinGecko top holders (Analyst plan)          |
| The token's switches      | Whether anyone can still mint more or freeze holders, who holds each switch, and any Token-2022 extensions                                                                                                                                                                     | Solana chain (`getAccountInfo`)               |
| Pools                     | The top 20 pools from CoinGecko, the 8 largest listed with their liquidity and volume and the rest summed, and any active pool 1% or more off the main pool                                                                                                                    | CoinGecko pools for the token                 |
| What a big trade costs    | Price impact of selling and buying $1K, $10K and $50K on the best route                                                                                                                                                                                                        | Jupiter quotes, compared with a $100 quote    |
| Who is buying and selling | Net flow, the biggest sellers (including those selling in slices) and the biggest buyers                                                                                                                                                                                       | CoinGecko trades from the 3 busiest pools     |
| How real is the volume    | Wallets that bought and sold back to flat in one pool, bots trading both ways in one block, arbitrage between pools, and trades CoinGecko marks as anomalous                                                                                                                   | The same trades                               |
| Team mode                 | Sign in as the team, lock tokens in a vault, propose, approve, reject and run moves, buy back, burn, give up a switch                                                                                                                                                          | Mobile Wallet Adapter                         |
| Alerts                    | A notification when money in pools falls 20% or more, a new pool opens (tokens with under 20 pools), a pool drifts 3% or more off price, the price moves 15% or more, a switch changes hands, or the team proposes, approves, runs or stops a vault move, plus a daily summary | The same desk data, checked in the background |

How it reports what it found:

- Trade windows are shown as measured, for example "300 trades over 1 h". Price gaps are compared only between pools
  with $5K or more that traded in the last hour; if fewer than two qualify, the app says so. Anything the app could not
  read is listed under "Couldn't check" instead of being shown as fine.
- The volume card names the wallets that bought and sold back to flat, with their amounts; bots, arbitrage and
  anomalous trades are shown as counts and dollar totals. There is no overall score.
- Giving up a switch appears only for the wallet that holds it, and vault votes only for members; buyback works from
  any wallet. Each action asks for confirmation, and the app reports success only once the transaction is confirmed.

## The team vault

A team vault is a [Squads v4](https://squads.so) multisig, the same program many Solana teams already use for their
treasuries. Token Desk sets it up for one purpose: holding team tokens in public view. The vault holds the team's own
tokens and the token's switches. It doesn't lock the money in the pools.

| Step          | What happens                                                                                                                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lock          | One transaction, one signature. It creates the vault (up to 5 members, how many approvals a move needs, a notice of up to 7 days), moves the chosen tokens in, and can hand over the mint and freeze switches. |
| Propose       | A member plans a move: send tokens, burn them, print more (when the vault holds the mint switch), or give up a switch for good. Proposing counts as that member's approval.                                    |
| Approve       | Other members approve or reject from their own phones. If enough members reject, the move is stopped and nothing leaves.                                                                                       |
| Notice period | Once approved, the move waits in public for the notice period. Starred holders get a notification that it was approved and when it can run.                                                                    |
| Run           | After the notice, any member runs it. Squads refuses an earlier run on chain (`TimeLockNotReleased`), so the countdown can't be skipped by a team that changes its mind.                                       |

What holders see on the token's desk:

- How much of the supply the vault holds, which switches it holds, how many approvals a move needs, and the notice.
- Each open proposal in plain words ("Move 50,000,000 TDD to 7xKX…9fQa"), how many approvals it has, and its countdown.
- For a move, what selling that amount at once would cost, from live Jupiter quotes.
- Changes to the vault's own rules (members, approvals, notice), including ones made in Squads' own app. Anything the
  app can't read is shown as "Do something Token Desk can't read: check it on Squads before it runs", never as
  harmless.
- A warning when a vault is weak: one approval, no notice, or a single key that can change the rules on its own.
  Vaults made in Token Desk have no such key: their rules change only through the same approvals and notice.

A vault only covers what is inside it. The Top holders card tags the team's wallets and the vault, and says how much
the known team wallets among the top 20 hold outside it, since those tokens can still move with no notice.

The vault's address is worked out from the wallet that created it, so the app finds it from the token's known team
wallets (switch holders and the creator CoinGecko records), with no list of vaults to keep.

## How Coingecko API is used

Apart from the depth table, the switches, the vault and the locks, every number on the desk comes from CoinGecko's
on-chain API. The mainnet server uses the Analyst plan.

| Endpoint                                                  | Used for                                                                                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `/onchain/networks/solana/tokens/{mint}/info`             | Name, logo, holder count and top-10 share, and the creator CoinGecko records (`developer_address`), used to find the team         |
| `/onchain/networks/solana/tokens/{mint}`                  | Price, market cap (or FDV when there is none) and 24h volume. The price also sizes the depth quotes and the vault's price impact. |
| `/onchain/networks/solana/tokens/{mint}/pools`            | The token's top 20 pools: liquidity, volume, buys and sells, and each pool's price for the gap check                              |
| `/onchain/networks/solana/pools/{pool}/trades`            | Trades with the wallet behind each one (and `is_anomalous`), for the flow and volume cards                                        |
| `/onchain/networks/solana/tokens/{mint}/top_holders`      | The 20 largest holders with labels and share of supply, for the Top holders card (Analyst plan)                                   |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | The Price card: the main pool's candles in USD for 24 hours, 7 days or 30 days, priced on the token's side of the pair            |

Four details affect whether the numbers are right. Tests for the first, second and fourth are in `server/test/`.

- CoinGecko gives a pool's price, buys and sells for its base token. When the token you're looking at is the quote
  side (JUP in the `MET / JUP` pool), the server reads the quote price and swaps buys with sells.
- A busy pool returns its latest 300 trades, which can cover only a few minutes. The app shows the time span
  those trades actually cover.
- CoinGecko labels some unknown holders "Wallet 3". The Top holders card shows only real labels, such as an exchange
  name, and the address otherwise. Without the Analyst plan the card shows as "Couldn't check".
- Spam pools against fake tickers can claim billions in liquidity (seen on USDC). A pool claiming over 2.5x the
  token's whole reserve, and over $1M, is left out of the desk and listed under "Couldn't check", so it can't become
  the main pool.

The CoinGecko key is a Cloudflare Worker secret. We searched the app's built JavaScript bundle for the key and for
`api.coingecko.com` and found neither.

Every screen that shows CoinGecko data has a "Powered by CoinGecko API" link to coingecko.com/en/api, as
CoinGecko's [attribution guide](https://brand.coingecko.com/resources/attribution-guide) asks for on-chain data.

## How Solana Mobile is used

The app is built on the official `expo-kit-wallet` template from the Solana Mobile CLI: Expo, React Native, Solana Kit, and
Mobile Wallet Adapter through `@wallet-ui/react-native-kit`. Every signature happens in the user's wallet.

- Signing in as the team uses Sign In With Solana (`signIn`), in one wallet visit. If the wallet holds a switch or is
  the creator CoinGecko records, the app says which.
- Vault actions (lock, propose, approve, reject, run) are Squads v4 instructions built by the server as unsigned v0
  transactions. The phone signs and sends them with the wallet and waits for confirmation.
- For a buyback, the server asks Jupiter for an unsigned SOL-to-token swap for the team's wallet. The phone signs and
  sends it with `signAndSendTransaction`, then waits for confirmation.
- Burn and giving up a switch use `burnChecked` and `setAuthority` with no new authority, for both classic SPL and
  Token-2022 tokens.
- Alerts run as an Android background task (`expo-background-task`) and post local notifications
  (`expo-notifications`). Tapping one opens that token.

The app uses mainnet by default, since that is where a token's market is. Devnet can be chosen in Settings, and the
app then reads token and vault data through the devnet copy of the server. The template's `.skr` domain and Seeker Genesis
Token badge on the Wallet tab are still there.

## How it was tested

| What                                  | How                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server logic                          | 111 unit tests (`npm test` in `server/`): pools, quote-side tokens, spam pools, flow, volume evidence, depth, lock decoding and schedules, vault input checks and proposal decoding, top holders, every route's input checks, the RPC proxy, the price chart, assetlinks, the devnet-only test tokens, log redaction |
| The whole vault flow, offline         | `server/scripts/vault-e2e.ts` runs the real Squads, Token and Token-2022 programs in LiteSVM: lock, propose, approve, early run refused, run after notice, reject                                                                                                                                                    |
| The whole vault flow, on devnet       | `server/scripts/vault-devnet.ts` drives the deployed devnet server with test wallets: locked 40% of a Token-2022 token and both switches (2 of 2, 5-minute notice), proposed a 5% move, approved it from the second member, had the early run refused, and ran it after the notice                                   |
| Holder screens                        | Android emulator against the devnet server: vault card, proposal countdown, "Done" after the run                                                                                                                                                                                                                     |
| Wallet flow with Fake Wallet          | Solana Mobile's Fake Wallet, the wallet judges may use, on the Android emulator against devnet: connect, sign in as the team, lock, propose, and run after the notice                                                                                                                                                |
| Market cards and team mode on a phone | An Android phone with Phantom on mainnet: the desk, signing in, a buyback, a burn, and alerts                                                                                                                                                                                                                        |
| Top holders                           | Live mainnet server with the Analyst key: for JUP, BONK and BERN the top-10 share from the list matches CoinGecko's own figure                                                                                                                                                                                       |
| Price chart                           | The server against CoinGecko: the 24-hour volume from BONK's candles matched the pool's own 24-hour figure, and asking for SOL's side of the Bonk/SOL pool returned SOL's price, not BONK's. On the Android emulator: BONK in all three ranges and BERN, a quiet token, over 7 days                                  |

## Architecture

```
Android app (Expo, official template)  ──>  Token Desk API (Cloudflare Worker, server/)
  Desk, team vault, team mode, alerts          ├─ CoinGecko on-chain API (key: Worker secret)
  signing in the user's wallet (MWA)           ├─ Jupiter quotes and swap building
                                               ├─ Squads v4 transaction building
                                               └─ Solana RPC (key: Worker secret), read-only for the phone (/rpc)
```

- `server/src/engine.ts`: pure functions for pools, price gaps, wallet flow, volume evidence, depth and top holders.
- `server/src/vault.ts`: building Squads transactions and reading vaults and proposals into plain words.
- `server/src/locks.ts`: decoding Streamflow and Jupiter Lock accounts.
- `server/src/index.ts`: `/api/desk`, `/api/chart`, `/api/vault`, `/api/locks`, `/api/flow`, `/api/depth`, `/api/buyback`, the
  read-only `/rpc` proxy, `/api/try` (devnet copy only) for free test tokens, and `/.well-known/assetlinks.json`, which
  lets wallets check that the app asking them to sign is really Token Desk.
- `server/public/`: the icon wallets show when the app asks to connect, and the
  [terms](https://token-desk.tester80.workers.dev/terms) and [privacy](https://token-desk.tester80.workers.dev/privacy)
  pages, also linked from Settings.
- `src/features/desk/`: the desk, the vault and team screens, and alerts in the app.

The phone sends its token and vault reads through `/rpc` because some phone networks can't resolve public RPC hosts,
which happened during testing. Routing through the server also keeps the RPC key off the phone. The template's `.skr`
name and Seeker Genesis Token checks on the Wallet tab still read the public mainnet node directly.

## Run it

You need Node 22, an Android phone or emulator with a Mobile Wallet Adapter wallet such as Phantom or Solflare, and an
Expo account for the cloud build.

### Server

```bash
cd server
npm install
cp .dev.vars.example .dev.vars   # put your CoinGecko key in it, and a keyed Solana RPC URL if you have one
npm test                          # unit tests
npm run dev                       # http://127.0.0.1:8787
# deploy: npx wrangler deploy, then npx wrangler secret put CG_API_KEY and SOLANA_RPC_URL (and JUP_API_KEY if you have one)
# devnet copy: npx wrangler deploy --env devnet, with its own SOLANA_RPC_URL and DEVNET_FAUCET_KEY secrets
```

### App

```bash
npm install
cp .env.example .env              # EXPO_PUBLIC_API_URL = your server
npx eas-cli build -p android --profile development   # dev client APK, install on the phone
npm run dev                       # Metro; the phone must be on the same Wi-Fi
```

The standalone APK that judges install comes from `npx eas-cli build -p android --profile preview`.

### Try a vault with test tokens

In the app, with any Mobile Wallet Adapter wallet (Solana Mobile's Fake Wallet works too):

1. On the home screen, under **Try the team vault**, tap **Switch to Devnet to try it**, then **Make me a test token**.
   The devnet server makes a Token Desk Demo (TDD) token whose whole supply and both switches belong to your wallet,
   and tops your wallet up to 0.02 devnet SOL for fees.
2. On the token's **Team** tab, sign in as the team, then lock some of it in a team vault. On devnet the notice starts
   at 1 minute, enough to watch the whole flow.
3. Propose a move, wait out the notice, and run it. The **Overview** tab shows what holders see at each step.

Approve each transaction in the wallet within about half a minute: it carries a recent blockhash that expires, and
Fake Wallet then reports it couldn't send it. Tapping the action again builds a fresh one. Stars and alerts are kept per
network, so tokens you starred on mainnet come back when you switch back in Settings.

`server/scripts/demo-token.ts` makes the same test token from the command line, for testing with several wallets.

## What's next

Not in this version:

- Claiming creator fees from pump.fun, Meteora and Raydium launch pools.
- Adding to the main pool from the team wallet, and locking or burning its LP tokens.

## License

Apache-2.0, same as the template.
