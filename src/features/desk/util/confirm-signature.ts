import { assertIsSignature, type GetBlockHeightApi, type GetSignatureStatusesApi, type Rpc } from '@solana/kit'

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
  let expired = false
  let readFailures = 0

  for (;;) {
    try {
      const {
        value: [status],
      } = await rpc.getSignatureStatuses([signature]).send()

      // Check the error first: a landed-but-failed transaction also reports a confirmation status.
      if (status?.err) throw new TransactionFailed(`The transaction failed on chain: ${JSON.stringify(status.err)}`)
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return signature
      if (expired) throw new TransactionFailed('The transaction expired before it landed. Nothing changed; try again.')

      expired = (await rpc.getBlockHeight({ commitment: 'confirmed' }).send()) > lastValidBlockHeight
      readFailures = 0
    } catch (e) {
      if (e instanceof TransactionFailed) throw e
      if (++readFailures >= 10) {
        // Carry the signature so the screen can link it: the transaction may have landed.
        throw Object.assign(
          new Error('Sent, but the chain could not be reached to confirm it. Check it on Solscan before retrying.'),
          { signature },
        )
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

class TransactionFailed extends Error {}
