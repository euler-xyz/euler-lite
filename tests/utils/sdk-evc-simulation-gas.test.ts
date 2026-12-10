import { ProviderService } from '@eulerxyz/euler-v2-sdk'
import { encodeFunctionData, type Address } from 'viem'
import { hyperEvm, mainnet } from 'viem/chains'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVC_ABI } from '~/abis/evc'
import { getEvcSimulationChainOverrides } from '~/utils/sdk-evc-simulation-gas'

const evc = '0xceAA7cdCD7dDBee8601127a9Abb17A974d613db4'
const other = '0x0000000000000000000000000000000000000001'
const simulation = { to: evc.toLowerCase() as Address, from: other, value: '0x0' as const, data: encodeFunctionData({ abi: EVC_ABI, functionName: 'batchSimulation', args: [[]] }) }
const batch = { ...simulation, data: encodeFunctionData({ abi: EVC_ABI, functionName: 'batch', args: [[]] }) }
const stateOverride = { [other]: { balance: '0x1' as const } }
const block = '0x330b865' as const
const callParams = [simulation, block, stateOverride] as [typeof simulation, typeof block, typeof stateOverride]

type Request = { id: number, method: string, params: unknown }

const buildProviders = async (batched: boolean) => {
  const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as Request | Request[]
    const respond = ({ id, method }: Request) => ({ jsonrpc: '2.0', id, result: method === 'eth_estimateGas' ? '0x1' : '0x' })
    return Response.json(Array.isArray(request) ? request.map(respond) : respond(request))
  })
  vi.stubGlobal('fetch', fetchMock)
  const overrides = getEvcSimulationChainOverrides(evc)
  const hyper = overrides?.[hyperEvm.id]
  const service = await ProviderService.build({
    [hyperEvm.id]: 'https://rpc.example.test/hyper',
    [mainnet.id]: 'https://rpc.example.test/mainnet',
  }, {
    viemNames: { [hyperEvm.id]: 'hyperEvm', [mainnet.id]: 'mainnet' },
    chains: {
      [hyperEvm.id]: { ...hyper, transport: { http: { ...hyper?.transport?.http, batch: batched } } },
      [mainnet.id]: { transport: { http: { batch: false } } },
    },
  })
  const requests = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  return { service, requests }
}

afterEach(() => vi.unstubAllGlobals())

describe('HyperEVM SDK EVC simulation gas', () => {
  it('does not configure an override without a HyperEVM EVC deployment', () => {
    expect(getEvcSimulationChainOverrides(undefined)).toBeUndefined()
  })

  it('sets only the gas on a standalone simulation, preserving the block and overrides', async () => {
    const { service, requests } = await buildProviders(false)
    await service.getProvider(hyperEvm.id).request({ method: 'eth_call', params: callParams })
    expect(requests()).toEqual([expect.objectContaining({
      method: 'eth_call',
      params: [{ ...simulation, gas: '0x5b8d80' }, block, stateOverride],
    })])
  })

  it('rewrites only the matching entries in a mixed SDK RPC batch', async () => {
    const { service, requests } = await buildProviders(true)
    const { request } = service.getProvider(hyperEvm.id)
    const nonEvc = { ...simulation, to: other }
    const explicitGas = { ...simulation, gas: '0x7a1200' as const }
    await Promise.all([
      request({ method: 'eth_call', params: callParams }),
      request({ method: 'eth_call', params: [batch, 'latest'] }),
      request({ method: 'eth_call', params: [nonEvc, 'latest'] }),
      request({ method: 'eth_call', params: [explicitGas, 'latest'] }),
      request({ method: 'eth_estimateGas', params: [simulation] }),
    ])
    expect(requests()).toEqual([[
      expect.objectContaining({ method: 'eth_call', params: [{ ...simulation, gas: '0x5b8d80' }, block, stateOverride] }),
      expect.objectContaining({ method: 'eth_call', params: [batch, 'latest'] }),
      expect.objectContaining({ method: 'eth_call', params: [nonEvc, 'latest'] }),
      expect.objectContaining({ method: 'eth_call', params: [explicitGas, 'latest'] }),
      expect.objectContaining({ method: 'eth_estimateGas', params: [simulation] }),
    ]])
  })

  it('leaves the same EVC selector on Ethereum unchanged', async () => {
    const { service, requests } = await buildProviders(false)
    await service.getProvider(mainnet.id).request({ method: 'eth_call', params: callParams })
    expect(requests()).toEqual([expect.objectContaining({ method: 'eth_call', params: callParams })])
  })
})
