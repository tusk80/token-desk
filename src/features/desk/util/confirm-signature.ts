import { assertIsSignature, type GetBlockHeightApi, type GetSignatureStatusesApi, type Rpc } from '@solana/kit'

// Submission is not confirmation: wait until the transaction lands (or fails, or its blockhash expires).
// From the template's solana-mobile-wallet guide.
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

  for (;;) {
    const {
      value: [status],
    } = await rpc.getSignatureStatuses([signature]).send()

    // Check the error first: a landed-but-failed transaction also reports a confirmation status.
    if (status?.err) throw new Error(`The transaction failed on chain: ${JSON.stringify(status.err)}`)
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return signature
    if (expired) throw new Error('The transaction expired before it landed. Nothing changed; try again.')

    expired = (await rpc.getBlockHeight({ commitment: 'confirmed' }).send()) > lastValidBlockHeight
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
