import { useSyncExternalStore } from 'react'
import { accountService, type AccountState } from '@/services/account'

export function useAccount(): AccountState {
  return useSyncExternalStore(accountService.subscribe, accountService.getState)
}
