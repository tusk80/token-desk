import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import type { useMobileWallet } from '@wallet-ui/react-native-kit'

import { confirmSignature } from '@/features/desk/util/confirm-signature'

type Wallet = ReturnType<typeof useMobileWallet>

// Signs and sends a transaction our API built, then waits until the chain confirms it. The wallet shows the
// user every instruction first; the API never holds a key, so this is the only place it can be signed.
export async function signBuilt(wallet: Wallet, built: { transaction: string; lastValidBlockHeight: string }) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(built.transaction))
  const { context } = await wallet.client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  const signature = getBase58Decoder().decode(await wallet.signAndSendTransaction(tx, context.slot))
  await confirmSignature({
    lastValidBlockHeight: BigInt(built.lastValidBlockHeight),
    rpc: wallet.client.rpc,
    signature,
  })
  return signature
}
