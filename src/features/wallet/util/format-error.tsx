export function formatError(error: unknown) {
  if (error instanceof Error) {
    // Mobile Wallet Adapter's wording; the reader needs the next step, not the protocol name.
    if (/no installed wallet/i.test(error.message)) {
      return 'No Solana wallet app on this phone. Install one such as Phantom or Solflare, then try again.'
    }
    // Fake Wallet's wording when the network refused it, most often because it expired waiting in the wallet.
    if (/transactions not submitted/i.test(error.message)) {
      return 'Your wallet couldn’t send it. It expires about a minute after it’s made, so try again and approve it promptly.'
    }
    return error.message
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message)
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }
  return 'Unknown error occurred'
}
