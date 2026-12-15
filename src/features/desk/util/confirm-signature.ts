import { assertIsSignature, type GetBlockHeightApi, type GetSignatureStatusesApi, type Rpc } from '@solana/kit'

// Longer than a blockhash lives (about 150 blocks, a minute or so), so it only stops a check the RPC keeps stalling.
const TIME_LIMIT_MS = 150_000

// Submission is not confirmation: wait until the transaction lands (or fails, or its blockhash expires).
// From the template's solana-mobile-wallet guide, plus: a failed status read is retried, not reported as a
// failed transaction, because the transaction may well have landed while the RPC hiccuped.
export async function confirmSignature({
  lastValidBlockHeight,
  rpc,
  signature,
}: {
  lastValidBlockHeight: bigint
  rpc: Rpc<GetBlockHeightApi & GetSignatureStatusesApi>
  signature: string
}) {
  assertIsSignature(signature)
  const deadline = Date.now() + TIME_LIMIT_MS
  let expired = false
  let readFailures = 0

  while (Date.now() < deadline) {
    try {
      // With history: once expired, this is the last look, and a transaction that landed a while back has left
      // the node's recent-status cache.
      const {
        value: [status],
      } = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send()

      // Check the error first: a landed-but-failed transaction also reports a confirmation status.
      if (status?.err) throw new TransactionFailed(`The transaction failed on chain: ${JSON.stringify(status.err)}`)
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return signature
      if (expired) throw new TransactionFailed('The transaction expired before it landed. Nothing changed; try again.')

      expired = (await rpc.getBlockHeight({ commitment: 'confirmed' }).send()) > lastValidBlockHeight
      readFailures = 0
    } catch (e) {
      if (e instanceof TransactionFailed) throw e
      if (++readFailures >= 10) throw unconfirmed(signature)
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw unconfirmed(signature)
}

// The chain couldn't be read, or kept saying "not yet". Carries the signature so the screen can link it: the
// transaction may have landed.
export const unconfirmed = (signature: string) =>
  Object.assign(new Error('Sent, but Token Desk couldn’t confirm it. Check it on Solscan before retrying.'), {
    signature,
  })

class TransactionFailed extends Error {}
