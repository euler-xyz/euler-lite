import type { BuildSDKOptions } from '@eulerxyz/euler-v2-sdk'
import type { Address, HttpTransportConfig } from 'viem'
import { numberToHex, toFunctionSelector } from 'viem'

export const HYPEREVM_CHAIN_ID = 999
const BATCH_SIMULATION_SELECTOR = toFunctionSelector('batchSimulation((address,address,uint256,bytes)[])')
// HyperEVM RPCs can default eth_call to the small block's 3M gas limit.
// EVC previews include before/after lens reads not present in the signed batch.
const HYPEREVM_EVC_SIMULATION_GAS = numberToHex(6_000_000)

type RpcRequest = { method: string, params?: unknown[] }
type Call = { to?: string, data?: string, gas?: string }

const withEvcSimulationGas = (evcAddress: Address): NonNullable<HttpTransportConfig['onFetchRequest']> => {
  const evc = evcAddress.toLowerCase()
  return (_request, init) => {
    if (typeof init.body !== 'string' || !init.body.includes(BATCH_SIMULATION_SELECTOR)) return

    // This is the SDK transport's own serialized JSON-RPC payload, not user input.
    const body = JSON.parse(init.body) as RpcRequest | RpcRequest[]
    let changed = false
    for (const request of Array.isArray(body) ? body : [body]) {
      if (request.method !== 'eth_call') continue
      const call = request.params?.[0] as Call | undefined
      if (call?.gas !== undefined || call?.to?.toLowerCase() !== evc) continue
      if (!call.data?.startsWith(BATCH_SIMULATION_SELECTOR)) continue

      call.gas = HYPEREVM_EVC_SIMULATION_GAS
      changed = true
    }
    if (changed) return { ...init, body: JSON.stringify(body) }
  }
}

export const getEvcSimulationChainOverrides = (hyperEvmEvc: Address | undefined): BuildSDKOptions['chains'] => {
  if (!hyperEvmEvc) return undefined
  return {
    [HYPEREVM_CHAIN_ID]: { transport: { http: { onFetchRequest: withEvcSimulationGas(hyperEvmEvc) } } },
  }
}
